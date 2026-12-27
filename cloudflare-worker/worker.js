const ORIGIN = "https://rmasinev24.github.io";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origin) });
    }
    if (url.pathname === "/health") {
      const response = json({ ok: true, service: "lumi-baby-sfu", transport: "cloudflare-realtime-sfu" });
      return withCors(response, origin);
    }
    if (!origin || origin !== ORIGIN) return json({ error: "Origin not allowed" }, 403);
    if (!url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);

    const code = String(request.headers.get("X-Lumi-Pair-Code") || "").trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return withCors(json({ error: "Invalid pairing code" }, 401), origin);

    const id = env.ROOMS.idFromName(code);
    const stub = env.ROOMS.get(id);
    const forwarded = new Request(new URL(url.pathname + url.search, "https://room.internal"), request);
    const response = await stub.fetch(forwarded);
    return withCors(response, origin);
  }
};

function cors(origin) {
  return {
    "access-control-allow-origin": origin === ORIGIN ? ORIGIN : "null",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Content-Type, X-Lumi-Pair-Code",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}
function withCors(response, origin) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors(origin))) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

export class LumiRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.state.blockConcurrencyWhile(async () => {
      this.room = (await this.state.storage.get("room")) || { createdAt: Date.now(), participants: {} };
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    await this.expireIfNeeded();

    try {
      if (path === "/api/room/create") return await this.createRoom(body);
      if (path === "/api/room/join") return await this.joinRoom(body);
      if (path === "/api/session") return await this.createSession(body);
      if (path === "/api/publish") return await this.publish(body);
      if (path === "/api/subscribe") return await this.subscribe(body);
      if (path === "/api/renegotiate") return await this.renegotiate(body);
      if (path === "/api/room/leave") return await this.leave(body);
      return json({ error: "Not found" }, 404);
    } catch (error) {
      return json({ error: error.message || "SFU request failed" }, 502);
    }
  }

  async save() { await this.state.storage.put("room", this.room); }
  async expireIfNeeded() {
    const parentJoined = !!this.room.participants.parent?.joined;
    if (!parentJoined && Date.now() - this.room.createdAt > 5 * 60 * 1000) {
      this.room = { createdAt: Date.now(), participants: {} };
      await this.save();
    }
  }
  async createRoom({ role }) {
    if (role !== "camera") return json({ error: "Only camera can create a room" }, 403);
    if (this.room.participants.camera) return json({ error: "Pairing room already exists" }, 409);
    this.room.createdAt = Date.now();
    this.room.participants.camera = { joined: true, sessionId: null };
    await this.save();
    return json({ ok: true });
  }
  async joinRoom({ role }) {
    if (role !== "parent" || !this.room.participants.camera) return json({ error: "Pairing room not found" }, 404);
    if (this.room.participants.parent?.joined) return json({ error: "Parent is already connected" }, 409);
    this.room.participants.parent = { joined: true, sessionId: null };
    await this.save();
    return json({ ok: true });
  }
  async createSession({ role }) {
    if (!["camera", "parent"].includes(role) || !this.room.participants[role]?.joined) return json({ error: "Pairing is not authorized" }, 403);
    const result = await this.sfu("/sessions/new", { method: "POST", noBody: true });
    const sessionId = result.sessionId;
    this.room.participants[role].sessionId = sessionId;
    await this.save();
    return json({ sessionId });
  }
  async publish({ role, sessionDescription, tracks }) {
    const participant = this.room.participants[role];
    if (!participant?.joined || !participant.sessionId || !Array.isArray(tracks) || !tracks.length) return json({ error: "Invalid publisher session" }, 403);
    if (!sessionDescription || sessionDescription.type !== "offer") return json({ error: "A local SDP offer is required" }, 400);
    const safeTracks = tracks.filter(t => t && t.location === "local" && typeof t.mid === "string" && ["camera-video", "camera-audio", "parent-audio"].includes(t.trackName));
    if (safeTracks.length !== tracks.length) return json({ error: "Invalid track list" }, 400);
    const result = await this.sfu(`/sessions/${participant.sessionId}/tracks/new`, {
      method: "POST", body: { sessionDescription, tracks: safeTracks }
    });
    participant.publications = safeTracks.map(t => t.trackName);
    await this.save();
    return json(result);
  }
  async subscribe({ role }) {
    const participant = this.room.participants[role];
    const otherRole = role === "camera" ? "parent" : "camera";
    const publisher = this.room.participants[otherRole];
    if (!participant?.joined || !participant.sessionId || !publisher?.sessionId || !publisher.publications?.length) {
      return json({ error: "Remote media is not published yet" }, 409);
    }
    const tracks = publisher.publications.map(trackName => ({
      location: "remote", sessionId: publisher.sessionId, trackName
    }));
    const result = await this.sfu(`/sessions/${participant.sessionId}/tracks/new`, {
      method: "POST", body: { tracks }
    });
    return json({ ...result, publisherSessionId: publisher.sessionId, tracks: publisher.publications });
  }
  async renegotiate({ role, sessionDescription }) {
    const participant = this.room.participants[role];
    if (!participant?.joined || !participant.sessionId || !sessionDescription || sessionDescription.type !== "answer") {
      return json({ error: "Invalid renegotiation request" }, 403);
    }
    const result = await this.sfu(`/sessions/${participant.sessionId}/renegotiate`, {
      method: "PUT", body: { sessionDescription }
    });
    return json(result);
  }
  async leave({ role }) {
    if (!["camera", "parent"].includes(role)) return json({ error: "Invalid role" }, 400);
    const participant = this.room.participants[role];
    if (participant?.sessionId) {
      try { await this.sfu(`/sessions/${participant.sessionId}/tracks/close`, { method: "PUT", body: { tracks: [] } }); } catch {}
    }
    delete this.room.participants[role];
    if (role === "camera" || !this.room.participants.parent) this.room = { createdAt: Date.now(), participants: {} };
    await this.save();
    return json({ ok: true });
  }
  async sfu(path, options) {
    const appId = this.env.CLOUDFLARE_SFU_APP_ID;
    const secret = this.env.CLOUDFLARE_SFU_APP_SECRET;
    if (!appId || !secret) throw new Error("Cloudflare SFU credentials are not configured");
    const init = {
      method: options.method,
      headers: { "Authorization": `Bearer ${secret}`, "Content-Type": "application/json" }
    };
    if (!options.noBody) init.body = JSON.stringify(options.body || {});
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/apps/${appId}${path}`, init);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.errorCode || data.errors?.length) {
      throw new Error(data.errorDescription || data.errors?.[0]?.message || `Cloudflare SFU returned HTTP ${response.status}`);
    }
    return data;
  }
}
