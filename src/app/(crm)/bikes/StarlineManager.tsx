"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { saveStarlineAction, starlinePreviewAction } from "./starline-actions";

type Preview = Extract<Awaited<ReturnType<typeof starlinePreviewAction>>, { ok: true }>["data"];
type Device = Preview["devices"][number];
type Choice = Parameters<typeof saveStarlineAction>[0]["choices"][number];
type Mode = Choice["mode"];
type RowPlan = { mode: Mode; code?: string; bikeId?: number };

function defaultPlan(device: Device, bikeId?: number): RowPlan {
  return bikeId ? device.bike?.id === bikeId ? { mode: "detach" } : { mode: "existing", bikeId } : { mode: "inventory" };
}
const syncTime = (date: string) => new Date(date).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short" });

export function StarlineManager({ bike }: { bike?: { id: number; code: string } }) {
  const title = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [plans, setPlans] = useState<Record<number, RowPlan>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function load(refresh = false) {
    setError("");
    start(async () => {
      try {
        const response = await starlinePreviewAction(refresh);
        if (!response.ok) return setError(response.error);
        setPreview(response.data);
        setSelected(new Set());
        setPlans({});
        if (refresh) setNotice(response.data.update === "waiting" ? "Список обновится после очередного разрешённого запроса." : "");
      } catch { setError("Не удалось получить предпросмотр StarLine"); }
    });
  }

  const rows = preview?.devices.filter((device) => !bike || device.bike?.id === bike.id || !device.bike) ?? [];
  const eligible = rows.filter((device) => !device.missingSince || !!device.importedAt);
  const plan = (device: Device) => plans[device.id] ?? defaultPlan(device, bike?.id);
  const update = (id: number, patch: RowPlan) => setPlans((previous) => ({ ...previous, [id]: patch }));
  const correction = rows.some((device) => selected.has(device.id) && !!device.bike && plan(device).mode !== "inventory");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const choices: Choice[] = [];
    for (const device of rows) {
      if (!selected.has(device.id)) continue;
      const row = plan(device);
      const common = { id: device.id, version: device.version };
      if (row.mode === "create") choices.push({ ...common, mode: row.mode, code: row.code ?? "" });
      else if (row.mode === "existing") choices.push({ ...common, mode: row.mode, bikeId: row.bikeId ?? 0 });
      else choices.push({ ...common, mode: row.mode });
    }
    start(async () => {
      try {
        const response = await saveStarlineAction({ choices, reason });
        if (!response.ok) return setError(response.error);
        setOpen(false);
        setNotice("Изменения StarLine сохранены.");
        router.refresh();
      } catch { setError("Не удалось подтвердить результат. Обновите список перед повтором."); }
    });
  }

  return <>
    <button className="btn btn-light" type="button" onClick={() => {
      setOpen(true); setReason(""); setNotice(""); load();
    }}>{bike ? "Настроить привязку" : "Импорт StarLine"}</button>
    {!open && notice && <span className="small soft" role="status">{notice}</span>}
    {open && <div className="modal-back" onMouseDown={(e) => {
      if (e.target === e.currentTarget && !pending) setOpen(false);
    }}>
      <form className="modal" style={{ maxWidth: 760, width: "100%", maxHeight: "90dvh", overflowY: "auto" }}
        aria-modal="true" aria-labelledby={title} role="dialog" onSubmit={submit}>
        <h2 className="h2" id={title}>{bike ? `StarLine · ${bike.code}` : "Предпросмотр импорта StarLine"}</h2>
        {!preview && pending && <p className="small soft">Загружаем список устройств…</p>}
        {preview && <>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <span className="small soft">{preview.sync.lastSuccess ? `Последнее чтение · ${syncTime(preview.sync.lastSuccess)} МСК` : "Снимка StarLine пока нет"}</span>
            <button type="button" className="btn btn-light" onClick={() => load(true)} disabled={pending || !preview.enabled}>Обновить список</button>
          </div>
          <span className="small soft">Воркер: {preview.sync.workerState === "POLLING" ? "автоопрос включён"
            : preview.sync.workerState === "PAUSED" ? "автоопрос выключен" : "нет свежего сигнала"}</span>
          {preview.sync.status === "ERROR" && <div className="note-box" role="status">
            {preview.sync.error === "LIMIT" ? "Запросы StarLine приостановлены по лимиту."
              : preview.sync.error === "INTERACTION" || preview.sync.error === "UNAUTHORIZED" ? "Требуется вход в StarLine (SMS или CAPTCHA)."
              : "StarLine недоступен."} Показан сохранённый список.
          </div>}
          {preview.sync.status === "OK" && preview.sync.error === "LIMIT" && <div className="note-box" role="status">Детальный опрос отложен из-за лимита StarLine.</div>}
          {notice && <span className="small soft">{notice}</span>}
          {!bike && eligible.length > 0 && <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={selected.size > 0 && selected.size === eligible.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(eligible.map((d) => d.id)) : new Set())} disabled={pending} />
            Выбрать все
          </label>}
          <div aria-label="Устройства StarLine" style={{ maxHeight: "46dvh", overflowY: "auto" }}>
            {rows.map((device) => {
              const enabled = !device.missingSince || !!device.importedAt;
              const checked = selected.has(device.id);
              const row = plan(device);
              const label = device.alias ?? "Без названия";
              return <div key={device.id} className="rule" style={{ alignItems: "start" }}>
                <input type={bike ? "radio" : "checkbox"} name={bike ? "device-for-bike" : undefined} aria-label={label}
                  checked={checked} disabled={pending || !enabled} onChange={(e) => {
                    if (bike) { setSelected(new Set([device.id])); return; }
                    const next = new Set(selected);
                    if (e.target.checked) next.add(device.id); else next.delete(device.id);
                    setSelected(next);
                  }} />
                <div className="t" style={{ flex: 1, overflowWrap: "anywhere", gap: 6 }}>
                  <b>{label}</b>
                  <span>{device.missingSince ? "Нет в последнем списке" : device.connection === "ONLINE" ? "На связи"
                    : device.connection === "OFFLINE" ? "Не на связи" : "Связь неизвестна"}
                    {" · ID …" + device.identifierEnd}
                    {device.bike ? ` · ${device.bike.code}` : device.importedAt ? " · В инвентаре" : ""}
                    {device.typeCode !== null ? ` · Тип ${device.typeCode}` : ""}</span>
                  {checked && (bike ? <span>{row.mode === "detach" ? "Снять привязку" : `Привязать к ${bike.code}`}</span> : <>
                    <select className="select" aria-label={`Действие · ${label}`} value={row.mode} disabled={pending}
                      onChange={(e) => update(device.id, { mode: e.target.value as Mode })}>
                      <option value="inventory">Сохранить устройство без привязки</option>
                      <option value="existing">Привязать к существующему велосипеду</option>
                      {!device.bike && !device.missingSince && <option value="create">Создать велосипед</option>}
                      {device.bike && <option value="detach">Снять привязку</option>}
                    </select>
                    {row.mode === "create" && <input className="input" placeholder="Например, VB-127" required maxLength={16}
                      aria-label={`Внутренний номер · ${label}`} value={row.code ?? ""} disabled={pending}
                      onChange={(e) => update(device.id, { ...row, code: e.target.value })} />}
                    {row.mode === "existing" && <select className="select" required aria-label={`Велосипед · ${label}`}
                      value={row.bikeId ?? ""} onChange={(e) => update(device.id, { ...row, bikeId: Number(e.target.value) })} disabled={pending}>
                      <option value="">Выберите велосипед</option>
                      {device.bike && <option value={device.bike.id}>{device.bike.code} · текущий</option>}
                      {preview.bikes.map((option) => <option key={option.id} value={option.id}>{option.code}</option>)}
                    </select>}
                  </>)}
                </div>
              </div>;
            })}
            {!rows.length && <div className="empty">Устройств для выбора нет</div>}
          </div>
          {correction && <div className="field">
            <label htmlFor={title + "-reason"}>Основание изменения привязки</label>
            <input id={title + "-reason"} className="input" required maxLength={250} disabled={pending}
              value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>}
        </>}
        {error && <div className="alert error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-light" onClick={() => setOpen(false)} disabled={pending}>Закрыть</button>
          <button className="btn btn-dark" disabled={pending || !selected.size}>{bike ? "Сохранить привязку" : `Импортировать · ${selected.size}`}</button>
        </div>
      </form>
    </div>}
  </>;
}
