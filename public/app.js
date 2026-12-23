(() => {
  const $ = (id) => document.getElementById(id);

  const LIMITS = { events: 100, dlq: 50, audit: 100 };
  const VISIBLE = 50;
  const STATUS_GROUPS = {
    all: null,
    pending: ['pending', 'retrying'],
    processing: ['processing'],
    processed: ['processed'],
    dead: ['dead']
  };

  const state = {
    events: [],
    dlq: [],
    audit: [],
    counts: { pending: null, processing: null, processed: null, dlq: null },
    eventFilter: 'all',
    auditFilter: 'all',
    search: '',
    openAudit: new Set(),
    lastRequest: null,
    busy: false
  };

  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const time = (value) => (value ? new Date(value).toLocaleTimeString() : '');

  const dateTime = (value) =>
    value
      ? new Date(value).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        })
      : '';

  const randomId = () => Math.floor(1000 + Math.random() * 9000);

  const newKey = () => {
    const id =
      window.crypto && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    return `evt-${id}`;
  };

  const api = async (path, options = {}) => {
    try {
      const response = await fetch(path, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        body
      };
    } catch {
      return { ok: false, status: 0, statusText: '', headers: new Headers(), body: { message: 'Network error' } };
    }
  };

  const upsert = (list, item, limit) => {
    const index = list.findIndex((entry) => entry._id === item._id);
    if (index >= 0) list[index] = item;
    else list.unshift(item);
    return list.slice(0, limit);
  };

  const renderKpis = () => {
    const { counts } = state;
    const show = (value) => (value === null ? '-' : String(value));
    $('kpiPending').textContent = show(counts.pending);
    $('kpiProcessing').textContent = show(counts.processing);
    $('kpiProcessed').textContent = show(counts.processed);
    $('kpiDlq').textContent = show(counts.dlq);
  };

  const totalOf = async (path) => {
    const result = await api(path);
    return result.ok ? result.body.total : null;
  };

  const loadCounts = async () => {
    const [pending, retrying, processing, processed, dlq] = await Promise.all([
      totalOf('/api/events?status=pending&limit=1'),
      totalOf('/api/events?status=retrying&limit=1'),
      totalOf('/api/events?status=processing&limit=1'),
      totalOf('/api/events?status=processed&limit=1'),
      totalOf('/api/dlq?limit=1')
    ]);
    state.counts = {
      pending: pending === null || retrying === null ? null : pending + retrying,
      processing,
      processed,
      dlq
    };
    renderKpis();
  };

  let countTimer = null;
  const refreshCounts = () => {
    clearTimeout(countTimer);
    countTimer = setTimeout(loadCounts, 300);
  };

  const filteredEvents = () => {
    const group = STATUS_GROUPS[state.eventFilter];
    const query = state.search.trim().toLowerCase();
    return state.events.filter(
      (event) =>
        (!group || group.includes(event.status || 'pending')) &&
        (!query ||
          event.idempotencyKey.toLowerCase().includes(query) ||
          event.type.toLowerCase().includes(query))
    );
  };

  const renderEvents = () => {
    const list = $('events');
    const matches = filteredEvents();
    list.replaceChildren();
    $('eventCount').textContent = `${matches.length} matching of ${state.events.length} loaded`;

    if (!matches.length) {
      const empty = node('li', 'empty');
      empty.append(
        node('strong', undefined, state.events.length ? 'No events match' : 'No events yet'),
        document.createTextNode(
          state.events.length ? 'Change the filter or search.' : 'Use a quick preset to send one.'
        )
      );
      list.append(empty);
      return;
    }

    matches.slice(0, VISIBLE).forEach((event) => {
      const status = event.status || 'pending';
      const item = node('li', 'item');
      const head = node('div', 'item-head');
      head.append(node('strong', 'item-title', event.type), node('span', `badge badge-${status}`, status));
      item.append(
        head,
        node(
          'div',
          'meta',
          `${event.source} - attempts ${event.attempts || 0} - replays ${event.replayCount || 0}`
        ),
        node('div', 'meta mono', event.idempotencyKey)
      );

      const times = [`Received ${dateTime(event.receivedAt)}`];
      if (event.processedAt && status === 'processed') times.push(`Processed ${dateTime(event.processedAt)}`);
      if (status === 'retrying' && event.nextAttemptAt) times.push(`Next retry ${time(event.nextAttemptAt)}`);
      item.append(node('div', 'meta', times.join(' - ')));

      if (event.lastError) item.append(node('p', 'error-text', `Last error: ${event.lastError}`));
      list.append(item);
    });
  };

  const replay = async (entry, button) => {
    button.disabled = true;
    const result = await api(`/api/dlq/${entry._id}/replay`, { method: 'POST' });
    $('dlqMessage').textContent = result.ok
      ? 'Replay queued. The event is back in the Events list.'
      : (result.body && result.body.message) || 'Replay failed';
    if (!result.ok) button.disabled = false;
  };

  const renderDlq = () => {
    const list = $('dlq');
    list.replaceChildren();

    if (!state.dlq.length) {
      const empty = node('li', 'empty');
      empty.append(
        node('strong', undefined, 'No failed events'),
        document.createTextNode(
          'Send the Fail -> DLQ preset. It uses up its retries in about 30 seconds and lands here.'
        )
      );
      list.append(empty);
      return;
    }

    state.dlq.slice(0, VISIBLE).forEach((entry) => {
      const item = node('li', 'item');
      const head = node('div', 'item-head');
      head.append(node('strong', 'item-title', entry.type), node('span', 'badge badge-dead', 'dead'));
      item.append(
        head,
        node('p', 'error-text', `Failure reason: ${entry.lastError || 'unknown'}`),
        node('div', 'meta', `${entry.attempts} attempts - last failed ${dateTime(entry.failedAt)}`),
        node('div', 'meta mono', entry.idempotencyKey)
      );
      const button = node('button', 'secondary', 'Replay event');
      button.type = 'button';
      button.addEventListener('click', () => replay(entry, button));
      item.append(button);
      list.append(item);
    });
  };

  const auditDetails = (log) => {
    const related = state.events.find((event) => event._id === log.event);
    const details = { event: log.event, ip: log.ip || null, userAgent: log.userAgent || null };
    details.payload = related ? related.payload : 'not in the loaded events';
    return JSON.stringify(details, null, 2);
  };

  const renderAudit = () => {
    const list = $('audit');
    const matches = state.audit.filter(
      (log) => state.auditFilter === 'all' || log.action === state.auditFilter
    );
    list.replaceChildren();

    if (!matches.length) {
      const empty = node('li', 'empty');
      empty.append(
        node('strong', undefined, 'No audit entries'),
        document.createTextNode(state.audit.length ? 'Change the action filter.' : 'Entries appear when events are sent.')
      );
      list.append(empty);
      return;
    }

    matches.slice(0, VISIBLE).forEach((log) => {
      const item = node('li', 'item');
      const head = node('div', 'item-head');
      head.append(node('span', `badge badge-${log.action}`, log.action), node('span', 'meta', dateTime(log.createdAt)));
      item.append(head, node('div', 'meta mono', log.idempotencyKey));

      const details = document.createElement('details');
      details.open = state.openAudit.has(log._id);
      details.addEventListener('toggle', () => {
        if (details.open) state.openAudit.add(log._id);
        else state.openAudit.delete(log._id);
      });
      details.append(node('summary', undefined, 'Details'), node('pre', undefined, auditDetails(log)));
      item.append(details);
      list.append(item);
    });
  };

  const renderAll = () => {
    renderKpis();
    renderEvents();
    renderDlq();
    renderAudit();
  };

  const loadAll = async () => {
    const [events, dlq, audit] = await Promise.all([
      api(`/api/events?limit=${LIMITS.events}`),
      api(`/api/dlq?limit=${LIMITS.dlq}`),
      api(`/api/audit-logs?limit=${LIMITS.audit}`)
    ]);
    if (events.ok) state.events = events.body.events;
    if (dlq.ok) state.dlq = dlq.body.entries;
    if (audit.ok) state.audit = audit.body.logs;
    renderAll();
    loadCounts();
  };

  const bindPills = (containerId, key, render) => {
    const container = $(containerId);
    container.addEventListener('click', (click) => {
      const button = click.target.closest('button[data-filter]');
      if (!button) return;
      state[key] = button.dataset.filter;
      container.querySelectorAll('button[data-filter]').forEach((pill) => {
        pill.setAttribute('aria-pressed', String(pill === button));
      });
      render();
    });
  };

  const showResult = (text) => {
    const output = $('result');
    output.textContent = text;
    output.classList.add('visible');
  };

  const setConnection = (live) => {
    $('connDot').classList.toggle('live', live);
    $('connText').textContent = live ? 'Live' : 'Offline';
  };

  const readForm = () => ({
    type: $('type').value.trim(),
    source: $('source').value.trim(),
    payload: $('payload').value.trim(),
    failure: $('failure').value,
    key: $('key').value.trim()
  });

  const writeForm = (values) => {
    $('type').value = values.type;
    $('source').value = values.source;
    $('payload').value = values.payload;
    $('failure').value = values.failure;
    $('key').value = values.key;
  };

  const setBusy = (busy) => {
    state.busy = busy;
    $('send').disabled = busy;
    document.querySelectorAll('[data-preset]').forEach((button) => {
      button.disabled = busy;
    });
  };

  const OUTCOMES = {
    201: 'Created. A new event was queued.',
    200: 'Duplicate key with the same body. The stored event was returned and nothing new was created.',
    422: 'Key reused with a different body. The request was rejected.'
  };

  const sendEvent = async () => {
    if (state.busy) return;
    const form = readForm();

    let payload = {};
    if (form.payload) {
      try {
        payload = JSON.parse(form.payload);
      } catch {
        showResult('Payload is not valid JSON');
        return;
      }
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      showResult('Payload must be a JSON object');
      return;
    }
    if (form.failure) payload = { ...payload, simulateFailure: form.failure === 'always' ? 'always' : true };

    const body = { type: form.type, payload };
    if (form.source) body.source = form.source;

    setBusy(true);
    const result = await api('/api/events', {
      method: 'POST',
      headers: { 'Idempotency-Key': form.key },
      body: JSON.stringify(body)
    });
    setBusy(false);

    if (result.status === 201) state.lastRequest = form;

    const replayed = result.headers.get('Idempotent-Replayed') === 'true';
    const heading = `HTTP ${result.status} ${result.statusText}${replayed ? ' (Idempotent-Replayed: true)' : ''}`;
    const outcome = OUTCOMES[result.status] || (result.body && result.body.message) || '';
    showResult(`${heading}\n${outcome}\n\n${JSON.stringify(result.body, null, 2)}`);
  };

  const PRESETS = {
    normal: () => ({
      type: 'order.created',
      source: 'web',
      payload: JSON.stringify({ orderId: randomId(), amount: 49.9 }),
      failure: '',
      key: newKey()
    }),
    dlq: () => ({
      type: 'payment.captured',
      source: 'billing',
      payload: JSON.stringify({ orderId: randomId(), amount: 120 }),
      failure: 'true',
      key: newKey()
    }),
    always: () => ({
      type: 'invoice.sync',
      source: 'erp',
      payload: JSON.stringify({ invoiceId: randomId() }),
      failure: 'always',
      key: newKey()
    }),
    resend: () => (state.lastRequest ? { ...state.lastRequest } : null),
    conflict: () => {
      if (!state.lastRequest) return null;
      let base = {};
      try {
        base = JSON.parse(state.lastRequest.payload || '{}');
      } catch {
        base = {};
      }
      return { ...state.lastRequest, payload: JSON.stringify({ ...base, changed: Date.now() }) };
    }
  };

  document.querySelector('.preset-grid').addEventListener('click', (click) => {
    const button = click.target.closest('button[data-preset]');
    if (!button) return;
    const values = PRESETS[button.dataset.preset]();
    if (!values) {
      showResult('Send an event first. This preset reuses the last successful request.');
      return;
    }
    writeForm(values);
    sendEvent();
  });

  $('eventForm').addEventListener('submit', (submit) => {
    submit.preventDefault();
    sendEvent();
  });

  $('newKey').addEventListener('click', () => {
    $('key').value = newKey();
  });

  $('search').addEventListener('input', (input) => {
    state.search = input.target.value;
    renderEvents();
  });

  bindPills('eventFilters', 'eventFilter', renderEvents);
  bindPills('auditFilters', 'auditFilter', renderAudit);

  $('key').value = newKey();

  const socket = io();
  socket.on('connect', () => {
    setConnection(true);
    loadAll();
  });
  socket.on('disconnect', () => setConnection(false));
  socket.on('event:upsert', (event) => {
    state.events = upsert(state.events, event, LIMITS.events);
    renderEvents();
    refreshCounts();
  });
  socket.on('dlq:upsert', (entry) => {
    if (entry.status === 'dead') state.dlq = upsert(state.dlq, entry, LIMITS.dlq);
    else state.dlq = state.dlq.filter((item) => item._id !== entry._id);
    renderDlq();
    refreshCounts();
  });
  socket.on('audit:new', (log) => {
    state.audit = upsert(state.audit, log, LIMITS.audit);
    renderAudit();
  });

  renderAll();
})();
