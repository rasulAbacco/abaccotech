// whatsapp/simulateWebhook.js
//
// 🆕 Local test tool: sends a correctly SIGNED fake Meta status webhook to
// your running backend, so you can check the webhook → database → dashboard
// path without waiting for Meta. It changes nothing on Meta's side.
//
// Usage (from the server folder, backend running):
//   node whatsapp/simulateWebhook.js <campaignId> <sent|delivered|read|failed> [count]
//
// Example:
//   node whatsapp/simulateWebhook.js 12 delivered 5
//   → marks 5 of campaign 12's ACCEPTED/SENT recipients as delivered
//
// Uses META_APP_SECRET and WHATSAPP_PHONE_NUMBER_ID from server/.env, and
// posts to http://localhost:<PORT>/webhooks/whatsapp (override with WEBHOOK_URL).

import "dotenv/config";
import crypto from "crypto";
import prisma from "./prisma.js";

const [campaignId, status = "delivered", countArg = "1"] = process.argv.slice(2);
const STATUSES = ["sent", "delivered", "read", "failed"];

async function main() {
  if (!campaignId || !STATUSES.includes(status)) {
    console.log("Usage: node whatsapp/simulateWebhook.js <campaignId> <sent|delivered|read|failed> [count]");
    process.exit(1);
  }
  const appSecret = process.env.META_APP_SECRET?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!appSecret) throw new Error("META_APP_SECRET is not set in server/.env");

  const recipients = await prisma.whatsAppCampaignRecipient.findMany({
    where: { campaignId: Number(campaignId), messageId: { not: null }, status: { in: ["ACCEPTED", "SENT", "DELIVERED"] } },
    take: Math.max(Number(countArg) || 1, 1),
    orderBy: { id: "asc" },
  });
  if (!recipients.length) throw new Error(`Campaign ${campaignId} has no recipients with a message id to update`);

  const now = Math.floor(Date.now() / 1000);
  const body = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || "0",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: phoneNumberId },
              statuses: recipients.map((r) => ({
                id: r.messageId,
                status,
                timestamp: String(now),
                recipient_id: r.phone,
                ...(status === "failed"
                  ? { errors: [{ code: 131000, title: "Simulated failure", message: "Simulated failure" }] }
                  : {}),
              })),
            },
          },
        ],
      },
    ],
  };

  const raw = JSON.stringify(body);
  const signature = "sha256=" + crypto.createHmac("sha256", appSecret).update(raw).digest("hex");
  const url = process.env.WEBHOOK_URL || `http://localhost:${process.env.PORT || 5002}/webhooks/whatsapp`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature },
    body: raw,
  });
  console.log(`POST ${url} → HTTP ${res.status}`);
  console.log(`Sent "${status}" for ${recipients.length} message(s). Refresh the campaign page to see it.`);
}

main()
  .catch((err) => {
    console.error("❌", err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());