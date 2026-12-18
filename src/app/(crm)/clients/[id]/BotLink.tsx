"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveBotLinkAction, createBotLinkAction, unlinkBotAction } from "../../actions";

type Props = { clientId: number; hasAccount: boolean; verified: boolean; activeLink: boolean; awaitingApproval: boolean };
const buttonStyle = { minHeight: 38, fontSize: 13 };

export function BotLink({ clientId, hasAccount, verified, activeLink, awaitingApproval }: Props) {
  const router = useRouter();
  const [link, setLink] = useState<{ url: string; expiresAt: string }>();
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const [pending, start] = useTransition();
  const revoke = (unlink: boolean) => start(async () => {
    const result = await unlinkBotAction(clientId, unlink);
    if (result.ok) setLink(undefined);
    setNotice(result.ok ? { ok: true, text: unlink ? "Аккаунт отключён" : "Ссылка отозвана" } : { ok: false, text: result.error });
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {!verified && <button type="button" className="btn btn-light" style={buttonStyle} disabled={pending}
          onClick={() => start(async () => {
            const result = await createBotLinkAction(clientId);
            if (!result.ok) { setNotice({ ok: false, text: result.error }); return; }
            setLink(result.data);
            setNotice(undefined);
          })}>{activeLink ? "Создать новую ссылку" : "Создать ссылку"}</button>}
        {activeLink && <button type="button" className="btn btn-light" style={buttonStyle} disabled={pending}
          onClick={() => start(() => router.refresh())}>Обновить статус</button>}
        {activeLink && <button type="button" className="btn btn-light" style={buttonStyle} disabled={pending}
          onClick={() => revoke(false)}>Отозвать ссылку</button>}
        {hasAccount && <button type="button" className="btn btn-light" style={buttonStyle} disabled={pending}
          onClick={() => confirm("Отключить текущий аккаунт Telegram?") && revoke(true)}>Отключить аккаунт</button>}
      </div>
      {link && activeLink && !awaitingApproval && <div className="field">
        <label htmlFor="telegram-invite">Персональная ссылка · до {new Date(link.expiresAt).toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" })} МСК</label>
        <input id="telegram-invite" className="input" readOnly value={link.url} onFocus={(event) => event.target.select()} />
        <button type="button" className="btn btn-light" style={{ ...buttonStyle, alignSelf: "flex-start" }}
          onClick={async () => {
            try { await navigator.clipboard.writeText(link.url); setNotice({ ok: true, text: "Ссылка скопирована" }); }
            catch { setNotice({ ok: false, text: "Скопируйте ссылку из поля" }); }
          }}>Скопировать ссылку</button>
      </div>}
      {awaitingApproval && <form className="field" onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const result = await approveBotLinkAction(clientId, code);
          if (result.ok) setCode("");
          setNotice(result.ok ? { ok: true, text: "Аккаунт подтверждён" } : { ok: false, text: result.error });
        });
      }}>
        <label htmlFor="telegram-approval">Код из личного чата с ботом</label>
        <input id="telegram-approval" className="input" inputMode="numeric" pattern="[0-9]{8}" maxLength={8}
          required value={code} onChange={(event) => setCode(event.target.value)} />
        <span className="small muted">Сверьте код с арендатором по уже известному вам каналу связи.</span>
        <button className="btn btn-dark" style={{ ...buttonStyle, alignSelf: "flex-start" }} disabled={pending}>Подтвердить аккаунт</button>
      </form>}
      {notice && <span className={notice.ok ? "small" : "field-error"} role="status">{notice.text}</span>}
    </div>
  );
}
