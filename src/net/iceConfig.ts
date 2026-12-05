export interface IceEnv {
  VITE_STUN_URLS?: string;
  VITE_TURN_URL?: string;
  VITE_TURN_USERNAME?: string;
  VITE_TURN_CREDENTIAL?: string;
}

/**
 * ICE servers for WebRTC. STUN alone connects most home networks; players behind strict NATs
 * (mobile carriers, some offices) need a TURN relay. Configure it with Vite env variables:
 *   VITE_STUN_URLS="stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302"
 *   VITE_TURN_URL="turn:turn.example.com:3478"  VITE_TURN_USERNAME=...  VITE_TURN_CREDENTIAL=...
 */
export function buildIceServers(env: IceEnv = {}): RTCIceServer[] {
  const stun = (env.VITE_STUN_URLS ?? 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const servers: RTCIceServer[] = [{ urls: stun }];
  if (env.VITE_TURN_URL) {
    servers.push({
      urls: env.VITE_TURN_URL,
      username: env.VITE_TURN_USERNAME,
      credential: env.VITE_TURN_CREDENTIAL,
    });
  }
  return servers;
}
