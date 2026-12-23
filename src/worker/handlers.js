const PROCESSING_TIME_MS = 300;

export const processEvent = async (event) => {
  const mode = event.payload?.simulateFailure;
  if (mode === 'always' || (mode === true && event.replayCount === 0)) {
    throw new Error('Simulated processing failure');
  }
  await new Promise((resolve) => setTimeout(resolve, PROCESSING_TIME_MS));
};
