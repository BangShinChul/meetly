import { useState } from "react";
import type { LoadedMeeting } from "../stores/meetingStore";

interface MarkdownExportButtonProps {
  meeting: LoadedMeeting | null;
}

export function formatMeetingMarkdown(meeting: LoadedMeeting): string {
  const lines: string[] = [];
  lines.push(`# ${meeting.title}`);
  lines.push("");
  lines.push(`**Date:** ${new Date(meeting.created_at).toLocaleDateString()}`);
  lines.push("");

  // Transcript
  lines.push("## Transcript");
  lines.push("");
  if (meeting.segments.length > 0) {
    for (let i = 0; i < meeting.segments.length; i++) {
      const seg = meeting.segments[i];
      const speaker = meeting.speaker_assignments[i] || "Speaker";
      const min = Math.floor(seg.start_ms / 60000);
      const sec = Math.floor((seg.start_ms % 60000) / 1000);
      const ts = `${min.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`;
      lines.push(`**[${ts}] ${speaker}:** ${seg.text}`);
      lines.push("");
    }
  } else if (meeting.transcript) {
    lines.push(meeting.transcript);
    lines.push("");
  }

  // Summary
  if (meeting.summary) {
    lines.push("## Summary");
    lines.push("");
    lines.push(meeting.summary.one_liner);
    lines.push("");

    if (meeting.summary.key_topics.length > 0) {
      lines.push("### Key Topics");
      lines.push("");
      meeting.summary.key_topics.forEach((t) => lines.push(`- ${t}`));
      lines.push("");
    }
    if (meeting.summary.decisions.length > 0) {
      lines.push("### Decisions");
      lines.push("");
      meeting.summary.decisions.forEach((d) => lines.push(`- ${d}`));
      lines.push("");
    }
    if (meeting.summary.action_items.length > 0) {
      lines.push("### Action Items");
      lines.push("");
      meeting.summary.action_items.forEach((a) => lines.push(`- ${a}`));
      lines.push("");
    }
    if (meeting.summary.next_steps.length > 0) {
      lines.push("### Next Steps");
      lines.push("");
      meeting.summary.next_steps.forEach((n) => lines.push(`- ${n}`));
      lines.push("");
    }
  }

  return lines.join("\n");
}

export default function MarkdownExportButton({ meeting }: MarkdownExportButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleExport = async () => {
    if (!meeting) return;
    const md = formatMeetingMarkdown(meeting);
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      className="btn btn-export-md"
      onClick={handleExport}
      disabled={!meeting}
      title="Copy as Markdown"
      data-testid="markdown-export-btn"
    >
      {copied ? "✓ Copied" : "📋 Export MD"}
    </button>
  );
}
