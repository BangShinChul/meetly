import { useState } from "react";
import { t } from "../i18n";

interface Props {
  isOnline: boolean;
  language: string;
}

export default function OfflineBanner({ isOnline, language }: Props) {
  const [dismissed, setDismissed] = useState(false);

  // Re-show on next offline event
  if (isOnline) {
    if (dismissed) setDismissed(false);
    return null;
  }

  if (dismissed) return null;

  return (
    <div className="offline-banner" data-testid="offline-banner">
      <span>{t("offline_banner", language)}</span>
      <button onClick={() => setDismissed(true)} className="offline-dismiss" data-testid="offline-dismiss">
        ×
      </button>
    </div>
  );
}
