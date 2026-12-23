import { io } from "socket.io-client";

let socket = null;

export const getSocket = () => {
  if (!socket) {
    const url = import.meta.env.VITE_SOCKET_URL || import.meta.env.VITE_API_URL || undefined;
    socket = io(url, {
      withCredentials: true,
      transports: ["websocket", "polling"]
    });
  }
  return socket;
};

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};
