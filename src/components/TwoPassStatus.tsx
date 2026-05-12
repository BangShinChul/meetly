import { useEffect, useState } from "react";
import { t } from "../i18n";

interface Props {
  status: "idle" | "running" | "complete" | "failed";
  language: string;
}

export default function TwoPassStatus({ status, language }: Props) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (status === "running") {
      setVisible(true);
    } else if (status === "complete") {
      const timer = setTimeout(() => setVisible(false), 2000);
      return () => clearTimeout(timer);
    } else {
      setVisible(false);
    }
  }, [status]);

  if (!visible) return null;

  return (
    <div className="two-pass-status" data-testid="two-pass-status">
      {status === "running" && (
        <span className="two-pass-spinner">⏳ {t("two_pass_running", language)}</span>
      )}
      {status === "complete" && (
        <span className="two-pass-done">✓ {t("final_transcript", language)}</span>
      )}
    </div>
  );
}
