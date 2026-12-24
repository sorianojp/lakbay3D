import { defineConfig, Plugin } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';

interface ServerPlayerState {
  id: string;
  name: string;
  color: string;
  lat: number;
  lng: number;
  heading: number;
  mode: 'drive' | 'walk';
  vehicleType: 'jeepney' | 'sedan' | 'scooter';
  speedKmh: number;
  placeName: string;
  streetName: string;
  deckLift: number;
  onSkyway: boolean;
  updatedAt: number;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function safeFinite(v: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function attachMultiplayerWs(httpServer: import('http').Server | null) {
  if (!httpServer) return;

  const wss = new WebSocketServer({ noServer: true });
  const players = new Map<string, ServerPlayerState>();
  const sockets = new Map<string, WebSocket>();
  let nextId = 1;

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws') return; // Let Vite HMR handle its own websocket path!

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  const broadcast = (excludeId: string, payload: unknown) => {
    const raw = JSON.stringify(payload);
    for (const [sid, client] of sockets.entries()) {
      if (sid === excludeId || client.readyState !== WebSocket.OPEN) continue;
      client.send(raw);
    }
  };

  wss.on('connection', (ws: WebSocket) => {
    const id = `u${nextId++}-${Math.random().toString(36).slice(2, 6)}`;
    sockets.set(id, ws);

    // Send current roster of active explorers
    ws.send(
      JSON.stringify({
        type: 'welcome',
        id,
        players: Array.from(players.values()),
      })
    );

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as {
          type?: string;
          state?: Partial<ServerPlayerState>;
        };

        if (msg.type === 'state' && msg.state) {
          const s = msg.state;
          const rawColor = String(s.color ?? '#10b981').trim();
          const player: ServerPlayerState = {
            id,
            name: String(s.name ?? 'Explorer').slice(0, 24),
            color: HEX_COLOR_RE.test(rawColor) ? rawColor : '#10b981',
            lat: safeFinite(s.lat, 16.0433, -85, 85),
            lng: safeFinite(s.lng, 120.3333, -180, 180),
            heading: safeFinite(s.heading, 0, -100, 100),
            mode: s.mode === 'walk' ? 'walk' : 'drive',
            vehicleType:
              s.vehicleType === 'sedan' || s.vehicleType === 'scooter'
                ? s.vehicleType
                : 'jeepney',
            speedKmh: safeFinite(s.speedKmh, 0, 0, 250),
            placeName: String(s.placeName ?? 'Pangasinan').slice(0, 48),
            streetName: String(s.streetName ?? '').slice(0, 48),
            deckLift: safeFinite(s.deckLift, 0, 0, 45),
            onSkyway: Boolean(s.onSkyway),
            updatedAt: Date.now(),
          };
          players.set(id, player);
          broadcast(id, { type: 'update', player });
        } else if (msg.type === 'horn') {
          broadcast(id, { type: 'horn', id });
        }
      } catch {
        // Ignore malformed packets
      }
    });

    const cleanup = () => {
      sockets.delete(id);
      if (players.delete(id)) {
        broadcast(id, { type: 'leave', id });
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });
}

function lakbayMultiplayerPlugin(): Plugin {
  return {
    name: 'lakbay-multiplayer-ws',
    configureServer(server) {
      attachMultiplayerWs(server.httpServer as import('http').Server | null);
    },
    configurePreviewServer(server) {
      attachMultiplayerWs(server.httpServer as import('http').Server | null);
    },
  };
}

export default defineConfig({
  plugins: [lakbayMultiplayerPlugin()],
  server: {
    port: 5173,
    host: true,
  },
});
