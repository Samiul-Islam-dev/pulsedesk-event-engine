import { Server } from 'socket.io';

let io = null;

export const attachRealtime = (httpServer) => {
  io = new Server(httpServer, { cors: { origin: '*' } });
  io.on('connection', (socket) => {
    console.log(`Socket connected: ${socket.id}`);
    socket.on('disconnect', () => console.log(`Socket disconnected: ${socket.id}`));
  });
  return io;
};

export const publish = (name, payload) => {
  if (io && payload) io.emit(name, JSON.parse(JSON.stringify(payload)));
};
