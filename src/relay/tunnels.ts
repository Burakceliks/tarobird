import { z } from "zod";
import { idSchema } from "../client-protocol/index.js";
import { MAX_VPS_ROUTES, routeLabelSchema } from "../client-protocol/routes.js";
import { loadRelayTls, relayTunnelSchema } from "./config.js";
import { RelayTunnel } from "./tunnel.js";
import { isLoopback } from "../hub/network.js";
import type { RelaySources } from "./sources.js";

export const namedRelayTunnelSchema = relayTunnelSchema.extend({
  id: idSchema,
  label: routeLabelSchema.optional(),
  screenUdpFallbackRelayId: idSchema.optional(),
});
export const relayTunnelsSchema = z.array(namedRelayTunnelSchema).min(1).max(MAX_VPS_ROUTES).superRefine((relays, ctx) => {
  if (new Set(relays.map((r) => r.id)).size !== relays.length) ctx.addIssue({ code: "custom", message: "Duplicate relay ID" });
  if (new Set(relays.map((r) => `${r.host.toLowerCase()}:${r.port}`)).size !== relays.length) ctx.addIssue({ code: "custom", message: "Duplicate relay tunnel endpoint" });
});
type Config = { relay?: z.infer<typeof relayTunnelSchema>; relays?: z.infer<typeof relayTunnelsSchema>; host: string; port: number; tls?: unknown; tlsListeners: { host: string; port: number }[] };
export function configuredRelays(config: Config): z.infer<typeof relayTunnelsSchema> {
  if (config.relay && config.relays) throw new Error("Use relays or legacy relay, not both");
  const values = config.relays ?? (config.relay ? [{ ...config.relay, id: "primary" }] : []);
  for (const relay of values) if (!config.tlsListeners.some((l) => isLoopback(l.host) && l.host === relay.targetHost && l.port === relay.targetPort) && !(config.tls && isLoopback(config.host) && config.host === relay.targetHost && config.port === relay.targetPort)) throw new Error(`Relay ${relay.id} target must match a configured loopback TLS listener`);
  return values;
}
type RelayEntry = { id: string; label?: string; tunnel: RelayTunnel; screenUdpFallbackRelayId?: string };

/** All tunnels stay connected. Losing one VPS never closes another VPS's sockets. */
export class RelayTunnels {
  constructor(readonly entries: RelayEntry[]) {}
  static async load(config: Config, warning: (code: string) => void = () => undefined, sources?: RelaySources): Promise<RelayTunnels> {
    const loaded = await Promise.all(configuredRelays(config).map(async ({ tls, ...relay }) => ({ ...relay, tls: await loadRelayTls(tls) })));
    return new RelayTunnels(loaded.map(({ id, label, screenUdpFallbackRelayId, ...relay }) => {
      const fallback = loaded.find(candidate => candidate.id === screenUdpFallbackRelayId && candidate.id !== id);
      // Both tunnels must reach this same Hub listener and use this Host's
      // certificate in the same relay CA and configured network destination.
      // The alternate still verifies its own TLS server name and obtains all
      // media credentials on its own live, authenticated control connection.
      const verified = fallback && fallback.host.toLowerCase() === relay.host.toLowerCase()
        && fallback.targetHost === relay.targetHost && fallback.targetPort === relay.targetPort
        && fallback.tls.ca.equals(relay.tls.ca) && fallback.tls.cert.equals(relay.tls.cert);
      if (screenUdpFallbackRelayId && !verified) warning(`${id}: screen_udp_fallback_unverified`);
      return {
        id, label, ...(verified ? { screenUdpFallbackRelayId } : {}),
        tunnel: new RelayTunnel({ ...relay, onWarning: code => warning(`${id}: ${code}`),
          onSource: (socket, source) => sources?.register(socket, id, source) }),
      };
    }));
  }
  screenUdpTunnel(routeId?: string): RelayTunnel | undefined {
    if (!routeId) return this.entries.find(entry => entry.tunnel.screenUdpEndpoint)?.tunnel;
    const entry = this.entries.find(candidate => candidate.id === routeId);
    if (!entry || entry.tunnel.screenUdpEndpoint || !entry.tunnel.online || !entry.screenUdpFallbackRelayId) return entry?.tunnel;
    // Only use the declared alternate, and only for new media setup. TCP and
    // signaling stay on the viewer's original route, even if the alternate dies.
    return this.entries.find(candidate => candidate.id === entry.screenUdpFallbackRelayId
      && candidate.tunnel.online && candidate.tunnel.screenUdpEndpoint)?.tunnel ?? entry.tunnel;
  }
  hasScreenUdpFallback(routeId: string): boolean {
    const ingress = this.entries.find(entry => entry.id === routeId)?.tunnel;
    return ingress !== undefined && this.screenUdpTunnel(routeId) !== ingress;
  }
  start(): void { this.entries.forEach(({ tunnel }) => tunnel.start()); }
  stop(): void { this.entries.forEach(({ tunnel }) => tunnel.stop()); }
  get status() { const servers = this.entries.map(({ id, label, tunnel }) => ({ id, ...(label ? { label } : {}), online: tunnel.online })); return { configured: !!servers.length, online: servers.some((r) => r.online), allOnline: !!servers.length && servers.every((r) => r.online), servers }; }
}
