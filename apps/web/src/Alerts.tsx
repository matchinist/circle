import { getDefinition } from "@circle/shared";
import type { Alert } from "./api.ts";
import { ago, Avatar } from "./brand.tsx";

const TEXT = { mention: "mentioned you in", response: "responded to your", comment: "commented on" };

export function Alerts({ alerts, onOpen }: { alerts: Alert[]; onOpen: (postId: string) => void }) {
  if (!alerts.length) return <p className="empty">No alerts yet.</p>;
  return (
    <>
      {alerts.map((alert) => (
        <button key={alert.id} className={alert.unread ? "alert unread" : "alert"} onClick={() => onOpen(alert.postId)}>
          <Avatar name={alert.actor.displayName} />
          <span>
            <strong>{alert.actor.displayName}</strong> {TEXT[alert.kind]} {getDefinition(alert.type).label}
            <small>{ago(alert.createdAt)}</small>
          </span>
        </button>
      ))}
    </>
  );
}
