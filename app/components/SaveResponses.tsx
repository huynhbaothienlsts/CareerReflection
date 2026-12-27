import { useEffect, useMemo, useRef, useState } from "react";
import type { Answers, ParticipantProfile, Task } from "../lib/types";

const RESPONSES_API = "https://script.google.com/macros/s/AKfycbwYDdwIkh2hVotIQ2iTgWo8vL9f76JtvOI2avvhMRxv4ZLFT9i9kbqSm8FJalFqFEUl/exec";
const ATTEMPT_KEY = "career-reflection-response-attempt-v2";
const SAVED_KEY = "career-reflection-response-saved-v2";

type SubmissionState = "idle" | "sending" | "saved" | "error";

function receipt(id: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const callback = "rspcb_" + crypto.randomUUID().replaceAll("-", "");
    const globals = window as unknown as Record<string, unknown>;
    const script = document.createElement("script");
    const cleanup = () => {
      window.clearTimeout(timer);
      script.remove();
      globals[callback] = () => {};
      window.setTimeout(() => { delete globals[callback]; }, 60000);
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("Đọc xác nhận quá thời gian"));
    }, 20000);
    globals[callback] = (data: { ok?: boolean; saved?: boolean }) => {
      cleanup();
      if (data?.ok !== true) reject(new Error("Không đọc được xác nhận"));
      else resolve(data.saved === true);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("Không kết nối được Google"));
    };
    const url = new URL(RESPONSES_API);
    url.searchParams.set("callback", callback);
    url.searchParams.set("id", id);
    url.searchParams.set("_", crypto.randomUUID());
    script.src = url.toString();
    document.head.appendChild(script);
  });
}

export default function SaveResponses({ enabled, answers, fullName, participant, tasks, ruleVersion }: {
  enabled: boolean;
  answers: Answers;
  fullName: string;
  participant: ParticipantProfile;
  tasks: Task[];
  ruleVersion: string;
}) {
  const [state, setState] = useState<SubmissionState>("idle");
  const [message, setMessage] = useState("");
  const sending = useRef(false);
  const choices = useMemo(() => tasks.map((task) => {
    const answer = answers[task.id];
    return {
      id: String(task.id),
      execution: answer?.execution || "",
      confidence: answer?.confidence ?? null,
      obstacle: answer?.obstacle || "",
      skipped: answer?.skipped === true
    };
  }), [answers, tasks]);
  const signature = useMemo(() => JSON.stringify({
    fullName: fullName.trim() || "Người dùng chọn không ghi",
    participant,
    ruleVersion,
    answers: choices
  }), [choices, fullName, participant, ruleVersion]);

  useEffect(() => {
    if (!enabled || sending.current) return;
    if (localStorage.getItem(SAVED_KEY) === signature) {
      queueMicrotask(() => {
        setState("saved");
        setMessage("Dữ liệu hoàn thành đã được lưu vào Google Sheets.");
      });
      return;
    }

    const send = async () => {
      if (!RESPONSES_API.startsWith("https://script.google.com/macros/s/") || !RESPONSES_API.endsWith("/exec")) {
        setState("error");
        setMessage("Chưa cấu hình URL Google Apps Script.");
        return;
      }
      sending.current = true;
      setState("sending");
      setMessage("Đang lưu dữ liệu hoàn thành vào Google Sheets…");
      try {
        let attempt: { id: string } | null = null;
        try { attempt = JSON.parse(localStorage.getItem(ATTEMPT_KEY) || "null"); } catch { /* Tạo mã mới bên dưới. */ }
        if (!attempt?.id) {
          attempt = { id: crypto.randomUUID() };
          localStorage.setItem(ATTEMPT_KEY, JSON.stringify(attempt));
        }
        const payload = JSON.stringify({
          id: attempt.id,
          fullName: fullName.trim() || "Người dùng chọn không ghi",
          participant,
          ruleVersion,
          consent: true,
          consentVersion: "responses-v2",
          answers: choices
        });

        for (let retry = 0; retry < 3; retry++) {
          try {
            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), 20000);
            try {
              await fetch(RESPONSES_API, {
                method: "POST",
                mode: "no-cors",
                credentials: "omit",
                body: new URLSearchParams({ payload }),
                signal: controller.signal
              });
            } finally {
              window.clearTimeout(timer);
            }
          } catch { /* Máy chủ có thể đã nhận dữ liệu, tiếp tục kiểm tra biên nhận. */ }

          try {
            if (await receipt(attempt.id)) {
              localStorage.setItem(SAVED_KEY, signature);
              setState("saved");
              setMessage("Đã lưu đầy đủ thông tin và 25 câu trả lời vào Google Sheets.");
              return;
            }
          } catch { /* Thử lại với cùng submission ID để tránh ghi trùng. */ }
          if (retry < 2) await new Promise((resolve) => window.setTimeout(resolve, 1500));
        }
        throw new Error("Không nhận được xác nhận lưu dữ liệu");
      } catch (error) {
        console.error("Response submission failed", error);
        setState("error");
        setMessage("Chưa lưu được dữ liệu. Vui lòng giữ kết nối mạng và tải lại trang để thử lại.");
      } finally {
        sending.current = false;
      }
    };

    void send();
  }, [choices, enabled, fullName, participant, ruleVersion, signature]);

  if (!enabled || state === "idle") return null;
  return (
    <div className={`submission-toast ${state}`} role="status" aria-live="polite">
      <span aria-hidden="true">{state === "sending" ? "…" : state === "saved" ? "✓" : "!"}</span>
      <p>{message}</p>
    </div>
  );
}
