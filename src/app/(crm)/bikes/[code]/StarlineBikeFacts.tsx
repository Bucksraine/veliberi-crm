import type { StarlineDevice } from "@prisma/client";
import { db } from "@/lib/db";
import { fmtDate, fmtTime } from "@/lib/dates";
import { starlineHealth } from "@/lib/starline-sync";
import { gpsLabel, hasBikeFix, staleFix } from "@/lib/starline-view";
import { StarlineManager } from "../StarlineManager";

const stamp = (date: Date) => fmtDate(date) + " · " + fmtTime(date) + " МСК";
const logKind: Record<string, string> = {
  LINKED: "Привязка", CREATED_BIKE: "Создан велосипед", REASSIGNED: "Перепривязка", DETACHED: "Привязка снята",
};

export async function StarlineBikeFacts({ bike, now }: {
  bike: { id: number; code: string; starlineDevice: StarlineDevice | null };
  now: Date;
}) {
  const device = bike.starlineDevice;
  const fix = device && hasBikeFix(device, now) ? device : null;
  const [sync, events] = await Promise.all([
    starlineHealth(),
    db.starlineBindingEvent.findMany({
      where: { OR: [{ fromBikeId: bike.id }, { toBikeId: bike.id }] },
      include: { device: { select: { alias: true } } }, orderBy: { id: "desc" }, take: 8,
    }),
  ]);

  return <section className="card pad" aria-label="GPS StarLine" style={{ display: "grid", gap: 12 }}>
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <h2 className="h2">GPS StarLine</h2>
      <StarlineManager bike={{ id: bike.id, code: bike.code }} />
    </div>
    {!device ? <span className="soft">Трекер не привязан</span> : <>
      <div className="facts">
        <div className="f"><span>Устройство</span><b style={{ overflowWrap: "anywhere" }}>{device.alias ?? "Без названия"}</b></div>
        <div className="f"><span>Подключение</span><b>{gpsLabel(device, sync.status, now)}</b></div>
        <div className="f"><span>Последняя активность</span><b>{device.activityAt ? stamp(device.activityAt) : "—"}</b></div>
        <div className="f"><span>Успешная синхронизация</span><b>{sync.lastSuccess ? stamp(new Date(sync.lastSuccess)) : "—"}</b></div>
        <div className="f"><span>Последняя позиция</span><b>
          {fix ? fix.lat.toFixed(5) + ", " + fix.lng.toFixed(5) : "Координат пока нет"}
        </b></div>
        <div className="f"><span>Время фиксации</span><b>
          {fix ? stamp(fix.fixAt) + (staleFix(fix.fixAt, now) ? " · устарела" : "") : "—"}
        </b></div>
        {fix && device.speedKmh !== null && <div className="f"><span>Скорость в последней точке</span><b>{device.speedKmh} км/ч</b></div>}
        {fix && device.accuracyM !== null && <div className="f"><span>Радиус точности</span><b>{device.accuracyM} м</b></div>}
        {device.voltageV !== null && <div className="f"><span>Напряжение по данным трекера</span><b>{device.voltageV} В</b></div>}
        {device.trackerPercent !== null && <div className="f"><span>Заряд трекера</span><b>{device.trackerPercent}%</b></div>}
        {device.telemetryAt && <div className="f"><span>Время замера питания</span><b>{stamp(device.telemetryAt)}</b></div>}
      </div>
    </>}
    {events.length > 0 && <details className="small">
      <summary>Журнал привязок StarLine</summary>
      <ul style={{ paddingLeft: 18, overflowWrap: "anywhere" }}>
        {events.map((event) => <li key={event.id}>
          {stamp(event.createdAt)} · {event.actorName} · {logKind[event.kind] ?? event.kind}
          {event.device.alias && " · " + event.device.alias}
          {" · " + (event.fromBikeCode ?? "—") + " → " + (event.toBikeCode ?? "—")}
          {event.reason && " · " + event.reason}
        </li>)}
      </ul>
    </details>}
  </section>;
}
