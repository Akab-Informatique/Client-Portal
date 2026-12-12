// Manual check of the tracker receiver:
//   node --import tsx scripts/fleet-simulate.ts <imei> [host] [port]
// Sends the handshake, then a walking Codec 8 sequence (one record per second, heading north-east).
import net from "node:net";
import { buildFrame, buildImei } from "../tests/helpers/teltonika.ts";

const [imei, host = "127.0.0.1", portArg = "5027"] = process.argv.slice(2);
if (!imei || !/^[0-9]{15}$/.test(imei)) {
  console.error("usage: fleet-simulate.ts <15-digit imei> [host] [port]");
  process.exit(1);
}

const sock = net.connect(Number(portArg), host);
let step = 0;
let lat = 46.0;
let lon = -73.0;
sock.on("error", (e) => console.error("error:", e.message));
sock.on("close", () => {
  console.log("closed");
  process.exit(0);
});
sock.on("data", (d) => {
  console.log("ack:", d.toString("hex"));
  if (d.length === 1 && d[0] === 0) sock.end();
  else if (d.length === 1) send();
  else if (++step < 10) setTimeout(send, 1000);
  else sock.end();
});
sock.on("connect", () => sock.write(buildImei(imei)));

function send() {
  lat += 0.0005;
  lon += 0.0005;
  const rec = {
    ts: new Date(), priority: 0, lat, lon, altitude: 30, angle: 45, satellites: 9, speedKmh: 40,
    gpsValid: true, eventIoId: 0, io: { "239": 1, "240": 1, "66": 12400 } as Record<string, number | string>,
  };
  sock.write(buildFrame([rec], { codec: 0x08 }));
}
