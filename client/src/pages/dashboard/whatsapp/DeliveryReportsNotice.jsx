// src/pages/dashboard/whatsapp/DeliveryReportsNotice.jsx
//
// 🆕 Shown on the campaign pages when messages are stuck at "Accepted".
// Meta only reports Sent / Delivered / Read / Failed through the webhook, so
// if the webhook isn't reaching the backend those numbers stay at 0. This
// box says which link in that chain is broken and how to fix it.

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Info, Loader2, RefreshCw, X } from "lucide-react";
import { waApi } from "./whatsappApi";
import { formatDateTime, formatNumber } from "./whatsappUtils";
import { secondaryBtn } from "./WhatsAppUI";

const API_URL = import.meta.env.VITE_API_URL || "";
const CALLBACK_URL = `${API_URL.replace(/\/+$/, "")}/webhooks/whatsapp`;
const IS_LOCAL = /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(API_URL);

// Common Meta failure codes worth explaining in plain words.
const FAILURE_HINTS = {
  131042: "Payment problem — add a valid payment method in Meta Business Settings → WhatsApp accounts → Payment settings.",
  131049: "Meta limited marketing messages to this user (per-user marketing limit). Not an error on your side.",
  131026: "The number isn't on WhatsApp or can't receive this message.",
  131047: "More than 24h since the user's last reply — only templates can be sent.",
  131050: "The user stopped marketing messages from you (opted out).",
  130472: "User is part of a Meta experiment — message not delivered.",
};

const DISMISS_KEY = "wa_delivery_notice_dismissed";
const readDismissed = () => {
  try {
    return localStorage.getItem(DISMISS_KEY) || "";
  } catch {
    return "";
  }
};

export default function DeliveryReportsNotice({ refreshKey }) {
  const [health, setHealth] = useState(null);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [message, setMessage] = useState("");
  const [dismissedSig, setDismissedSig] = useState(readDismissed);

  const load = useCallback(async (check = false) => {
    try {
      const d = await waApi.webhookHealth(check);
      setHealth(d.webhook);
    } catch {
      /* page-level error boxes already cover the backend being down */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (!health) return null;
  const { delivery, runtime, config } = health;
  const failureHints = (delivery.topFailureCodes || []).filter((f) => FAILURE_HINTS[f.code]);
  if (!delivery.staleAccepted && !failureHints.length) return null;

  // Hide the box once dismissed — it comes back by itself if the numbers change.
  const signature = `${delivery.staleAccepted}|${failureHints.map((f) => `${f.code}:${f.count}`).join(",")}`;
  if (dismissedSig === signature) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, signature);
    } catch {
      /* storage blocked — just hide for this session */
    }
    setDismissedSig(signature);
  };

  // Webhook is fine when Meta has sent status updates recently and nothing was rejected.
  // Then leftover "Accepted" rows are messages Meta simply never reported on — not a setup problem.
  const lastStatusMs = delivery.lastStatusEventAt ? new Date(delivery.lastStatusEventAt).getTime() : 0;
  const webhookWorking =
    config.appSecret &&
    config.webhookVerifyToken &&
    !runtime.rejectedSignatures &&
    lastStatusMs > Date.now() - 24 * 60 * 60_000;

  const check = async () => {
    setChecking(true);
    setMessage("");
    await load(true);
    setChecking(false);
    setOpen(true);
  };

  const subscribe = async () => {
    setSubscribing(true);
    setMessage("");
    try {
      await waApi.subscribeWebhook();
      setMessage("Subscribed. New messages will report Sent / Delivered / Read once Meta can reach your Callback URL.");
      await load(true);
    } catch (err) {
      setMessage(err.message);
    } finally {
      setSubscribing(false);
    }
  };

  // Work out the most likely broken link.
  let reason;
  if (!config.appSecret || !config.webhookVerifyToken) {
    reason = `Add ${[!config.webhookVerifyToken && "WHATSAPP_VERIFY_TOKEN", !config.appSecret && "META_APP_SECRET"]
      .filter(Boolean)
      .join(" and ")} to server/.env and restart the backend.`;
  } else if (runtime.rejectedSignatures > 0) {
    reason = `Meta is calling the webhook but ${formatNumber(runtime.rejectedSignatures)} call(s) were rejected: ${runtime.lastRejectReason}.`;
  } else if (!runtime.lastRequestAt && !delivery.lastEventAt) {
    reason = IS_LOCAL
      ? "Meta has never called the webhook. Your backend runs on localhost, which Meta can't reach from the internet."
      : "Meta has never called the webhook. The Callback URL or the account subscription isn't set up yet.";
  } else if (webhookWorking) {
    reason = `Your webhook is working (last status update ${formatDateTime(delivery.lastStatusEventAt)}). Meta hasn't sent a status for these yet — it often reports late (sometimes hours) when the number can't receive the message or Meta is holding it. They update on their own as reports arrive; nothing on your side needs fixing.`;
  } else {
    reason = `The last webhook arrived ${formatDateTime(delivery.lastEventAt || runtime.lastRequestAt)}, but these messages have no report yet.`;
  }

  const subscribed = health.subscribedApps;
  const appSubscribed = Array.isArray(subscribed) && subscribed.length > 0;

  return (
    <div
      className={`${
        webhookWorking
          ? "bg-sky-500/10 border-sky-500/30 text-sky-100"
          : "bg-amber-500/10 border-amber-500/30 text-amber-100"
      } border rounded-xl px-4 py-3 text-sm mb-6`}
    >
      <div className="flex gap-3">
        {webhookWorking ? (
          <Info className="w-5 h-5 shrink-0 text-sky-400 mt-0.5" />
        ) : (
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
        )}
        <div className="min-w-0 flex-1">
          {delivery.staleAccepted > 0 && (
            <>
              <p className={`font-semibold ${webhookWorking ? "text-sky-300" : "text-amber-300"}`}>
                {formatNumber(delivery.staleAccepted)} message{delivery.staleAccepted === 1 ? "" : "s"} {delivery.staleAccepted === 1 ? "has" : "have"} no delivery report from Meta
              </p>
              <p className="mt-0.5">
                Meta accepted them, but Sent / Delivered / Read / Failed only arrive through the webhook. {reason}
              </p>
            </>
          )}
          {failureHints.map((f) => (
            <p key={f.code} className="mt-1">
              <span className={`font-semibold ${webhookWorking ? "text-sky-300" : "text-amber-300"}`}>
                {formatNumber(f.count)} failed with code {f.code}:
              </span>{" "}
              {FAILURE_HINTS[f.code]}
            </p>
          ))}

          <div className="flex flex-wrap gap-2 mt-3">
            {!webhookWorking && (
              <button onClick={() => setOpen((v) => !v)} className={`${secondaryBtn} py-1.5`}>
                {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />} How to fix
              </button>
            )}
            <button onClick={check} disabled={checking} className={`${secondaryBtn} py-1.5`}>
              {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Check with Meta
            </button>
            <button onClick={dismiss} className={`${secondaryBtn} py-1.5`} title="Hide until the numbers change">
              <X className="w-4 h-4" /> Dismiss
            </button>
          </div>
          {message && <p className="mt-2 text-amber-200">{message}</p>}

          {open && !webhookWorking && (
            <div className="mt-3 space-y-3 text-amber-100/90">
              {Array.isArray(subscribed) && (
                <div className="flex flex-wrap items-center gap-2">
                  {appSubscribed ? (
                    <span className="flex items-center gap-1.5 text-green-300">
                      <CheckCircle2 className="w-4 h-4" /> WhatsApp account is subscribed to:{" "}
                      {subscribed.map((a) => a.name || a.id).join(", ")}
                    </span>
                  ) : (
                    <>
                      <span className="text-red-300">No app is subscribed to this WhatsApp account — Meta sends it no webhooks.</span>
                      <button onClick={subscribe} disabled={subscribing} className={`${secondaryBtn} py-1.5`}>
                        {subscribing && <Loader2 className="w-4 h-4 animate-spin" />} Subscribe app now
                      </button>
                    </>
                  )}
                </div>
              )}
              {health.subscribedAppsError && <p className="text-red-300">Meta: {health.subscribedAppsError}</p>}

              <ol className="list-decimal pl-5 space-y-1.5">
                <li>
                  The backend must be reachable on a public <b>HTTPS</b> URL.
                  {IS_LOCAL && (
                    <> Locally, use a tunnel (e.g. <code>ngrok http 5002</code>) or test on the deployed backend.</>
                  )}
                </li>
                <li>
                  Meta Developers → your app → WhatsApp → <b>Configuration</b> → Webhook: Callback URL{" "}
                  <code className="break-all">{IS_LOCAL ? "https://<public-backend>/webhooks/whatsapp" : CALLBACK_URL}</code>, Verify
                  token = <code>WHATSAPP_VERIFY_TOKEN</code> from server/.env → <b>Verify and save</b>.
                </li>
                <li>
                  In the same page, under Webhook fields, <b>Subscribe</b> to <code>messages</code>.
                </li>
                <li>
                  <code>META_APP_SECRET</code> must be the App Secret of that same app (App settings → Basic).
                </li>
                <li>
                  The WhatsApp Business Account must be subscribed to the app — use <b>Check with Meta</b> above, then{" "}
                  <b>Subscribe app now</b> if needed.
                </li>
                <li>
                  If Meta shows <b>“Missing valid payment method”</b>, add one — business-initiated (template) messages are not delivered
                  without it and will report as Failed (131042).
                </li>
              </ol>
              <p className="text-amber-200/80">
                Reports only apply to messages sent while the webhook works. Messages sent before that stay at “Accepted” —
                Meta has no API to fetch old statuses.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}