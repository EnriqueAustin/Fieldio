"use client";

import { io } from "socket.io-client";
import { useAuthStore } from "../store/auth";

// Ensure this matches your API URL
const SOCKET_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

// The API rejects sockets without an access token. `auth` as a callback is
// re-read on every (re)connect, so a rotated token is picked up automatically.
export const socket = io(SOCKET_URL, {
    path: "/socket.io",
    withCredentials: true,
    autoConnect: false, // We connect explicitly in components or layout
    auth: (cb) => cb({ token: useAuthStore.getState().accessToken ?? "" }),
});

// Reconnect with the new token when it rotates; drop the socket on logout.
if (typeof window !== "undefined") {
    let lastToken = useAuthStore.getState().accessToken;
    // The server closes sockets on deactivation or role change; socket.io never
    // auto-reconnects those, so the next token (e.g. new role) reconnects here.
    let droppedByServer = false;
    socket.on("disconnect", (reason) => {
        droppedByServer = reason === "io server disconnect";
    });
    socket.on("connect", () => {
        droppedByServer = false;
    });
    useAuthStore.subscribe((state) => {
        if (state.accessToken === lastToken) return;
        lastToken = state.accessToken;
        if (!state.accessToken) {
            socket.disconnect();
        } else if (socket.connected || socket.active || droppedByServer) {
            socket.disconnect().connect();
        }
    });
}
