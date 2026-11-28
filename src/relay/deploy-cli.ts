import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { probeScreenUdp } from "./screen-udp-probe.js";
import { defaultHubDirectory } from "../hub/config.js";
import { deployRelay, inspectRemoteRelay, prepareRelayDeployment, validateSshHost } from "./deploy.js";

const verifyScreenMedia = "On the controlled computer, enable Screen control → UDP boost (experimental). In an authorized viewer, open … → Performance overlay → Active route and look for UDP · VPS relay while frames render.";
const screenChoices = `Screen transport for a new relay:
  TCP only (default): omit --screen-udp and relay.screenUdp.
  TCP + experimental screen UDP: use --screen-udp <VPS public IPv4> or relay.screenUdp.
Omitting the flag preserves relay.screenUdp from the deployment file.
For screen UDP, allow IPv4 UDP on the shared tunnel port in the VPS firewall and cloud security group. Each host's HTTPS entry and the existing tunnel still use TCP.
720p/1080p can negotiate UDP with compatible endpoints. 2K and Up to 3K currently use TCP.
${verifyScreenMedia}`;

export async function runRelayDeploymentCli(argv: string[]): Promise<void> {
  const args = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      host: { type: "string" },
      config: { type: "string" },
      "state-dir": { type: "string" },
      "dry-run": { type: "boolean" },
      "screen-udp": { type: "string" },
      human: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command] = args.positionals;
  if (args.values.help || !args.values.host) {
    console.log(`hub relay deploy --host <SSH alias> [--config <relay-deploy.json>] [--screen-udp <public IPv4>] [--dry-run] [--human | --json]
hub relay status --host <SSH alias>
Dedicated Debian/Ubuntu VPS with systemd; known SSH host and root/passwordless sudo required.
Dry run validates inputs without connecting to SSH and prints JSON by default. Use --human for a readable plan or receipt, or --json for a single JSON document on apply.

${screenChoices}`);
    return;
  }
  if (command === "status") { console.log(JSON.stringify(await inspectRemoteRelay(args.values.host), null, 2)); return; }
  if (command !== "deploy") throw new Error("Unknown relay deployment command");
  const { host, human, json } = args.values;
  if (human && json) throw new Error("Choose either --human or --json");
  validateSshHost(host);
  const config = path.resolve(args.values.config ?? path.join(args.values["state-dir"] ?? defaultHubDirectory(), "relay-deploy.json"));
  const plan = await prepareRelayDeployment(config, fileURLToPath(new URL("../../relay-runtime.mjs", import.meta.url)), undefined, { screenUdpAddress: args.values["screen-udp"] });
  const { revision, ports, screenTransport } = plan.summary;
  const udp = plan.udpCheck;
  const mode = udp ? "TCP + experimental screen UDP" : "TCP only";
  if (args.values["dry-run"]) {
    if (human) console.log(`Relay plan for ${host} (revision ${revision})
Planned screen transport: ${mode}.
Per-host HTTPS (TCP): ${[ports.public, ...(ports.additionalPublic ?? [])].join(", ")}.
Shared tunnel: TCP ${ports.tunnel}${udp ? `, screen UDP ${udp.port}` : ""}.

${screenChoices}`);
    else console.log(JSON.stringify({ host, ...plan.summary }, null, 2));
    return;
  }

  const { output, health } = await deployRelay(host, plan);
  if (!human && !json) console.log(output);
  const reachable = udp ? await probeScreenUdp(udp.address, udp.port) : null;
  const screenUdp = {
    configured: !!udp,
    ...(udp ? { port: udp.port } : {}),
    reachableFromOperator: reachable,
    media: "not-tested",
  };
  if (json) {
    console.log(JSON.stringify({ host, revision, health, screenTransport, screenUdp }, null, 2));
    return;
  }
  if (!human && udp) console.log(JSON.stringify({ screenUdpReachableFromOperator: reachable, port: udp.port }));
  if (!human && !process.stdout.isTTY) {
    if (reachable === false) console.error("UDP probe timed out. Check the VPS security group and firewall for the shared tunnel port.");
    return;
  }
  const message = [
    `Relay deployed (revision ${revision}). Host tunnel: ${health.connected ? "connected" : "not connected"}.`,
    `Configured screen transport: ${mode}.`,
    ...(udp ? [
      `Shared tunnel UDP ${udp.port}: ${reachable ? "reachable from this operator (STUN reply)" : "no verified reply from this operator; check the VPS firewall and cloud security group"}.`,
      `Screen UDP media: not tested. ${verifyScreenMedia}`,
    ] : []),
  ].join("\n");
  if (human) console.log(message);
  else console.error(message);
}
