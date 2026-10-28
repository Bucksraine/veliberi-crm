"use client";

import { useState, useTransition } from "react";
import { unlinkBotAction } from "../../actions";

export function BotLink({ clientId, link, linked }: { clientId: number; link: string; linked: boolean }) {
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <button
        type="button"
        className="btn btn-light"
        style={{ minHeight: 38, fontSize: 13 }}
        onClick={async () => {
          await navigator.clipboard.writeText(link);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Ссылка скопирована" : "Скопировать ссылку на бота"}
      </button>
      {linked && (
        <button
          type="button"
          className="btn btn-light"
          style={{ minHeight: 38, fontSize: 13 }}
          disabled={pending}
          onClick={() => confirm("Отключить бота? Курьер перестанет получать напоминания, пока снова не перейдёт по ссылке.") && start(async () => void (await unlinkBotAction(clientId)))}
        >
          Отключить
        </button>
      )}
    </div>
  );
}
