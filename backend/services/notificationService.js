const nodemailer = require('nodemailer');

const groqService = require('./aiClient'); // Groq primary with Gemini failover
const { Expo } = require('expo-server-sdk');

// ── Expo Setup ────────────────────────────────────────────────────────────────
const expo = new Expo();

// ── Gmail (Nodemailer) Setup ──────────────────────────────────────────────────
// Ensure valid credentials before creating transporter or it will error
const isEmailEnabled = !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);

let mailTransporter = null;
if (isEmailEnabled) {
  mailTransporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    family: 4,               // Force IPv4 to prevent IPv6 DNS timeout delays
    pool: true,              // Reuse persistent connections to avoid repeated TLS handshakes
    maxConnections: 5,       // Allow up to 5 concurrent connections
    maxMessages: 100,        // Max messages per connection before recycling
    rateDelta: 1000,         // Rate limit window: 1 second
    rateLimit: 5,            // Max 5 messages per second to keep within Gmail policy
    auth: {
      user: (process.env.GMAIL_USER || '').trim(),
      pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, ''),
    },
  });
}

// ── Brevo (HTTPS API) Setup ───────────────────────────────────────────────────
// Preferred sender: an HTTPS API call (~0.3s) instead of an SMTP handshake (5-7s).
// Requires BREVO_API_KEY and a verified sender (BREVO_SENDER_EMAIL, defaults to GMAIL_USER).
const BREVO_API_KEY = (process.env.BREVO_API_KEY || '').trim();
const BREVO_SENDER_EMAIL = (process.env.BREVO_SENDER_EMAIL || process.env.GMAIL_USER || '').trim();
const BREVO_SENDER_NAME = process.env.BREVO_SENDER_NAME || 'CitiVoice Admin';
const isBrevoEnabled = !!(BREVO_API_KEY && BREVO_SENDER_EMAIL);

// ── Google Apps Script (HTTPS Webhook) Setup ─────────────────────────────────
// Zero-cost, port-443 HTTPS failover that sends directly from your Gmail via MailApp.
// Works reliably on Render even when SMTP ports (465/587) are blocked or Brevo is down.
const GAS_EMAIL_WEBHOOK_URL = (process.env.GAS_EMAIL_WEBHOOK_URL || '').trim();
const GAS_EMAIL_SECRET = (process.env.GAS_EMAIL_SECRET || '').trim();
const isGasEnabled = !!GAS_EMAIL_WEBHOOK_URL;

const sendViaBrevo = async (to, subject, htmlContent, plainText) => {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': BREVO_API_KEY,
      'Content-Type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: BREVO_SENDER_NAME, email: BREVO_SENDER_EMAIL },
      to: [{ email: to }],
      subject,
      htmlContent,
      textContent: plainText,
    }),
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Brevo API ${res.status}: ${data.message || JSON.stringify(data)}`);
  }
  return { messageId: data.messageId, response: `Brevo accepted (${res.status})`, provider: 'brevo' };
};

const sendViaGasWebhook = async (to, subject, htmlContent, plainText) => {
  const res = await fetch(GAS_EMAIL_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'follow',
    body: JSON.stringify({
      secret: GAS_EMAIL_SECRET || undefined,
      to,
      subject,
      htmlBody: htmlContent,
      plainBody: plainText,
      senderName: BREVO_SENDER_NAME,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text().catch(() => '');
  let data = {};
  try {
    data = JSON.parse(text);
  } catch (_) {}
  if (!res.ok || data.ok === false) {
    throw new Error(`GAS Webhook ${res.status}: ${data.error || text.slice(0, 160)}`);
  }
  return { messageId: data.messageId || `gas-${Date.now()}`, response: 'GAS Webhook accepted', provider: 'gas_webhook' };
};

/**
 * Sends an email via Brevo API -> Google Apps Script Webhook (HTTPS) -> Gmail SMTP (fallback)
 * @param {string} to - Recipient email address
 * @param {string} subject - Email subject
 * @param {string} htmlContent - HTML formatted email body
 * @param {string} [textContent] - Optional plain text alternative (auto-generated if omitted)
 */
const sendEmail = async (to, subject, htmlContent, textContent = null) => {
  if (!to) return null;
  if (!isEmailEnabled && !isBrevoEnabled && !isGasEnabled) {
    console.log(`\n📧 [SIMULATION] EMAIL NOTIFICATION TO: ${to}`);
    console.log(`SUBJECT: ${subject}`);
    console.log(`CONTENT: ${htmlContent} \n`);
    return { messageId: 'simulated' };
  }

  // Generate plain-text fallback so spam filters do not penalize HTML-only emails
  const plainText =
    textContent ||
    htmlContent
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  if (isBrevoEnabled) {
    try {
      const started = Date.now();
      const info = await sendViaBrevo(to, subject, htmlContent, plainText);
      console.log(`📧 [Brevo] Email sent to ${to} in ${Date.now() - started}ms: ${info.messageId}`);
      return info;
    } catch (error) {
      console.error(`❌ [Brevo] Failed for ${to}:`, error.message || error);
      if (!isGasEnabled && !isEmailEnabled) return null;
      console.log(`↩️  Falling back to ${isGasEnabled ? 'Google Apps Script HTTPS Webhook' : 'Gmail SMTP'}...`);
    }
  }

  if (isGasEnabled) {
    try {
      const started = Date.now();
      const info = await sendViaGasWebhook(to, subject, htmlContent, plainText);
      console.log(`📧 [GAS Webhook] Email sent to ${to} in ${Date.now() - started}ms`);
      return info;
    } catch (error) {
      console.error(`❌ [GAS Webhook] Failed for ${to}:`, error.message || error);
      if (!isEmailEnabled) return null;
      console.log('↩️  Falling back to Gmail SMTP...');
    }
  }

  if (!isEmailEnabled || !mailTransporter) return null;

  try {
    const info = await mailTransporter.sendMail({
      from: `"CitiVoice Admin" <${process.env.GMAIL_USER}>`,
      to,
      subject,
      text: plainText,
      html: htmlContent,
      headers: {
        'X-Priority': '1',
        'X-MSMail-Priority': 'High',
        'Importance': 'high',
      },
    });
    console.log(`📧 Email sent to ${to}: ${info.messageId}`);
    return info;
  } catch (error) {
    console.error(`❌ Failed to send email to ${to}:`, error.message || error);
    return null;
  }
};



/**
 * Simple HTML escaping to prevent injection in emails
 */
const escapeHTML = (str) => {
  if (!str) return '';
  return str.replace(
    /[&<>"']/g,
    (m) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[m],
  );
};

/**
 * Unified command to fire both Email and SMS to a user's known contacts
 * @param {Object} user
 * @param {String} subject
 * @param {String} defaultMessage - The standard message (used as fallback or context)
 * @param {String} notificationContext - Context for the AI to generate a better message
 */
const notifyUser = async (user, subject, defaultMessage, notificationContext, concernId = null) => {
  if (!user) return;

  // Resolve target citizen info if user is a concern object or missing email
  let targetUser = { ...user };
  if (!targetUser.email && (targetUser.user_id || targetUser.id)) {
    try {
      const pool = require('../db');
      const uid = targetUser.user_id || targetUser.id;
      const [rows] = await pool.query('SELECT name, email, fcm_token FROM users WHERE id = ?', [uid]);
      if (rows && rows.length > 0) {
        targetUser.email = rows[0].email;
        targetUser.name = targetUser.name || rows[0].name;
        targetUser.fcm_token = targetUser.fcm_token || rows[0].fcm_token;
      }
    } catch (e) {
      console.error('[NotificationService] User lookup error:', e.message);
    }
  }

  const safeName = escapeHTML(targetUser.name || 'Citizen');

  let finalMessage = defaultMessage;

  // 1. Generate an empathetic personalized message using Gemini / Groq AI
  if (groqService.isAvailable() && notificationContext) {
    const prompt = `
      You are the official public service assistant for the City Government of Kabankalan.
      Write a short, professional, empathetic, and reassuring notification message for citizen ${targetUser.name || 'Citizen'}.
      Context of Update: ${notificationContext}
      
      Instructions:
      - Keep it concise (2-3 sentences max).
      - Do NOT include greetings, salutations, or the recipient's name at the start (the official email header already displays "Dear [Name]").
      - Start directly with the official update (e.g., "We would like to inform you that...").
      - Warm, professional, respectful tone representing the City Government of Kabankalan.
      - Ensure the message concludes with a complete, fully formed sentence.
    `;

    const aiGenerated = await groqService.generateText(prompt, {
      temperature: 0.5,
      maxTokens: 1024,
    });
    if (aiGenerated) {
      finalMessage = aiGenerated.trim();
    }
  }

  const safeMsg = escapeHTML(finalMessage);

  // 2. Format HTML for emails (Official Government Executive Template)
  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 40px 15px; background-color: #0f172a; color: #334155;">
      
      <!-- Main Container Card -->
      <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.3); border: 1px solid #1e293b;">
        
        <!-- Top Official Banner -->
        <div style="background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 60%, #1d4ed8 100%); padding: 32px 24px; text-align: center; color: #ffffff;">
          
          <div style="display: inline-block; padding: 4px 14px; background: rgba(217, 119, 6, 0.2); border: 1px solid rgba(245, 158, 11, 0.5); border-radius: 20px; font-size: 10px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #fbbf24; margin-bottom: 10px;">
            Republic of the Philippines · City of Kabankalan
          </div>

          <h1 style="margin: 0; font-size: 24px; font-weight: 900; letter-spacing: -0.5px; color: #ffffff;">
            CitiVoice Public Service
          </h1>
          <div style="font-size: 12px; font-weight: 600; color: #93c5fd; letter-spacing: 1px; text-transform: uppercase; margin-top: 4px;">
            City Government of Kabankalan · Official Citizen Update
          </div>
        </div>

        <!-- Body Content -->
        <div style="padding: 30px 24px;">
          <div style="font-size: 16px; font-weight: 800; color: #0f172a; margin-bottom: 16px;">
            Dear ${safeName},
          </div>

          <!-- Highlight Message Box -->
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-left: 5px solid #2563eb; border-radius: 12px; padding: 20px; font-size: 14px; color: #1e293b; line-height: 1.6; margin-bottom: 24px; box-shadow: 0 4px 12px rgba(0,0,0,0.03);">
            ${safeMsg.replace(/\n/g, '<br/>')}
          </div>

          <div style="font-size: 13px; color: #475569; line-height: 1.5; margin-bottom: 24px;">
            The City Government of Kabankalan is committed to responding promptly to community concerns. Thank you for actively contributing to the safety and improvement of our city.
          </div>
        </div>

        <!-- Official Footer -->
        <div style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 20px 24px; text-align: center;">
          <div style="font-size: 12px; font-weight: 700; color: #0f172a; margin-bottom: 4px;">
            City Government of Kabankalan
          </div>
          <div style="font-size: 11px; color: #64748b; line-height: 1.5;">
            CitiVoice Governance Network<br/>
            This is an automated official update. Please do not reply directly to this notification.
          </div>
        </div>

      </div>
    </div>
  `;

  // Determine user contacts (handling cases where they might be empty)
  const emailPromise = targetUser.email ? sendEmail(targetUser.email, subject, htmlBody) : Promise.resolve();

  // Push Notification via Expo
  let pushPromise = Promise.resolve();
  const targetConcernId = concernId || (targetUser.user_id ? targetUser.id : null);
  if (targetUser.fcm_token && Expo.isExpoPushToken(targetUser.fcm_token)) {
    const messages = [
      {
        to: targetUser.fcm_token,
        sound: 'default',
        title: subject,
        body: finalMessage,
        data: {
          subject,
          concern_id: targetConcernId,
          concernId: targetConcernId,
        },
      },
    ];

    pushPromise = (async () => {
      try {
        const chunks = expo.chunkPushNotifications(messages);
        for (let chunk of chunks) {
          await expo.sendPushNotificationsAsync(chunk);
        }
        console.log(`🚀 Push Notification sent to ${targetUser.name || 'User'}`);
      } catch (error) {
        console.error('❌ Failed to send Push Notification:', error);
      }
    })();
  } else if (targetUser.fcm_token) {
    console.log(`⚠️ Push Token is invalid for user ${targetUser.name}: ${targetUser.fcm_token}`);
  }

  // Run efficiently in parallel
  await Promise.all([emailPromise, pushPromise]);
};

/**
 * Sends an official notification email to a city department when a concern is approved.
 * @param {Object} concern - The concern details
 * @param {String} approvalNotes - Official approval notes or directives
 * @param {Object} deptInfo - Department object { name, email, contact_phone }
 * @param {String} approvedByName - Name of the official who approved it
 */
const notifyDepartmentOnApproval = async (concern, approvalNotes, deptInfo, approvedByName = "Office of the City Mayor") => {
  if (!deptInfo || (!deptInfo.email && !process.env.GMAIL_USER)) {
    console.log(`⚠️ Cannot notify department: No target email provided.`);
  }

  const targetEmail = deptInfo?.email || process.env.GMAIL_USER;
  const deptName = escapeHTML(deptInfo?.name || concern.department || 'Assigned Department');
  const safeTitle = escapeHTML(concern.title);
  const safeDesc = escapeHTML(concern.description);
  const safeCategory = escapeHTML(concern.category);
  const safePriority = escapeHTML(concern.priority);
  const safeLocation = escapeHTML(concern.location_address || 'Not specified');
  const safeCitizen = escapeHTML(concern.user_name || 'Citizen Report');
  const safeBarangay = escapeHTML(concern.user_barangay || 'N/A');
  const safeNotes = escapeHTML(approvalNotes || 'Approved for immediate evaluation and action.');
  const approverLabel = approvedByName && approvedByName !== 'City Admin' 
    ? `Office of the City Mayor (${escapeHTML(approvedByName)})`
    : 'Office of the City Mayor';

  const hasCoords = concern.location_lat && concern.location_lng && !isNaN(parseFloat(concern.location_lat)) && !isNaN(parseFloat(concern.location_lng));
  const citiVoiceMapUrl = hasCoords
    ? `http://localhost:8080/map?concernId=${concern.id}&lat=${concern.location_lat}&lng=${concern.location_lng}`
    : `http://localhost:8080/map?concernId=${concern.id}`;
  const googleMapsUrl = hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${concern.location_lat},${concern.location_lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(concern.location_address ? `${concern.location_address}, Kabankalan City` : `Barangay ${concern.user_barangay || ''}, Kabankalan City`)}`;

  const subject = `[EXECUTIVE DIRECTIVE] Office of the City Mayor — ${concern.title}`;

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 40px 15px; background-color: #0f172a; color: #334155;">
      
      <!-- Main Container Card -->
      <div style="max-width: 640px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.3); border: 1px solid #1e293b;">
        
        <!-- Official Header Banner -->
        <div style="background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 60%, #1d4ed8 100%); padding: 36px 28px 28px 28px; text-align: center; color: #ffffff; position: relative;">
          
          <!-- Top Gold Seal Divider -->
          <div style="display: inline-block; padding: 4px 14px; background: rgba(217, 119, 6, 0.2); border: 1px solid rgba(245, 158, 11, 0.5); border-radius: 20px; font-size: 10px; font-weight: 800; letter-spacing: 2.5px; text-transform: uppercase; color: #fbbf24; margin-bottom: 12px;">
            Republic of the Philippines · City of Kabankalan
          </div>

          <h1 style="margin: 0; font-size: 26px; font-weight: 900; letter-spacing: -0.5px; color: #ffffff; font-family: 'Segoe UI', Arial, sans-serif;">
            Office of the City Mayor
          </h1>
          <div style="font-size: 13px; font-weight: 600; color: #93c5fd; letter-spacing: 1px; text-transform: uppercase; margin-top: 4px;">
            Official Executive Directive & Department Assignment
          </div>

          <!-- Document Number Pill -->
          <div style="margin-top: 20px; display: inline-block; background: rgba(255, 255, 255, 0.1); backdrop-filter: blur(8px); padding: 8px 18px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.15); font-size: 12px; font-family: monospace; color: #e2e8f0;">
            DIRECTIVE REF: <strong style="color: #ffffff;">MAYORAL-DIRECTIVE-${concern.id}</strong>
          </div>
        </div>

        <!-- Content Area -->
        <div style="padding: 32px 28px;">

          <!-- Executive Approval Alert Box -->
          <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-left: 6px solid #16a34a; border-radius: 12px; padding: 20px; margin-bottom: 28px;">
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
              <span style="background: #16a34a; color: #ffffff; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; padding: 5px 12px; border-radius: 20px; display: inline-block;">
                ✓ ACTION APPROVED BY CITY MAYOR
              </span>
              <span style="font-size: 11px; color: #166534; font-weight: 700; text-transform: uppercase;">
                Priority: ${safePriority}
              </span>
            </div>
            
            <div style="font-size: 18px; font-weight: 800; color: #0f172a; margin-top: 10px; line-height: 1.3;">
              Assigned Department: <span style="color: #1d4ed8;">${deptName}</span>
            </div>
            <div style="font-size: 13px; color: #475569; margin-top: 6px;">
              Authority: <strong>${approverLabel}</strong>
            </div>
          </div>

          <!-- Report Details Table Card -->
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 22px; margin-bottom: 28px;">
            <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px; color: #64748b; margin-bottom: 14px; border-bottom: 1px solid #cbd5e1; padding-bottom: 8px;">
              📄 Citizen Concern Metadata & Location
            </div>

            <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #334155;">
              <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 8px 0; color: #64748b; font-weight: 600; width: 130px;">Report Title:</td>
                <td style="padding: 8px 0; font-weight: 700; color: #0f172a;">${safeTitle}</td>
              </tr>
              <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 8px 0; color: #64748b; font-weight: 600;">Category:</td>
                <td style="padding: 8px 0; font-weight: 600; color: #1e40af;">${safeCategory}</td>
              </tr>
              <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 10px 0; color: #64748b; font-weight: 600; vertical-align: top;">Location / Area:</td>
                <td style="padding: 10px 0;">
                  <a href="${citiVoiceMapUrl}" target="_blank" style="color: #1d4ed8; text-decoration: underline; font-weight: 700; font-size: 13.5px;" title="Click to open location in CitiVoice MapView">
                    📍 ${safeLocation} (Barangay ${safeBarangay}) ↗
                  </a>
                  <div style="margin-top: 6px; font-size: 11px;">
                    <a href="${citiVoiceMapUrl}" target="_blank" style="display: inline-block; color: #2563eb; text-decoration: none; font-weight: 600; background: #eff6ff; padding: 3px 8px; border-radius: 4px; border: 1px solid #bfdbfe; margin-right: 6px;">
                      🗺️ Open in MapView
                    </a>
                    <a href="${googleMapsUrl}" target="_blank" style="display: inline-block; color: #059669; text-decoration: none; font-weight: 600; background: #ecfdf5; padding: 3px 8px; border-radius: 4px; border: 1px solid #a7f3d0;">
                      📍 View on Google Maps
                    </a>
                  </div>
                </td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #64748b; font-weight: 600;">Reporting Citizen:</td>
                <td style="padding: 8px 0; color: #0f172a;">👤 ${safeCitizen}</td>
              </tr>
            </table>
          </div>

          <!-- Citizen Description Block -->
          <div style="margin-bottom: 28px;">
            <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px; color: #475569; margin-bottom: 10px;">
              📝 Reported Problem Summary
            </div>
            <div style="background: #ffffff; border: 1px solid #cbd5e1; border-left: 4px solid #64748b; border-radius: 8px; padding: 16px 20px; font-size: 14px; color: #1e293b; line-height: 1.6;">
              ${safeDesc.replace(/\n/g, '<br/>')}
            </div>
          </div>

          <!-- Executive Directive Notes Box -->
          <div style="margin-bottom: 32px;">
            <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px; color: #1e3a8a; margin-bottom: 10px;">
              🏛️ Executive Instructions & Action Required
            </div>
            <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-left: 5px solid #2563eb; border-radius: 10px; padding: 18px 20px; font-size: 14px; color: #1e40af; line-height: 1.6; font-weight: 500;">
              ${safeNotes.replace(/\n/g, '<br/>')}
            </div>
          </div>

          <!-- Official Call to Action Buttons -->
          <div style="text-align: center; margin: 36px 0 24px 0;">
            <a href="http://localhost:8080/concerns/${concern.id}" target="_blank" style="display: inline-block; background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%); color: #ffffff; text-decoration: none; padding: 14px 26px; border-radius: 10px; font-size: 14px; font-weight: 800; letter-spacing: 0.5px; box-shadow: 0 8px 16px rgba(15,23,42,0.25); margin: 4px;">
              🏛️ Open Concern Details →
            </a>
            <a href="${citiVoiceMapUrl}" target="_blank" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 14px 26px; border-radius: 10px; font-size: 14px; font-weight: 800; letter-spacing: 0.5px; box-shadow: 0 8px 16px rgba(37,99,235,0.25); margin: 4px;">
              🗺️ Open in MapView →
            </a>
          </div>

        </div>

        <!-- Official Footer -->
        <div style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 24px 28px; text-align: center;">
          <div style="font-size: 12px; font-weight: 700; color: #0f172a; margin-bottom: 4px;">
            City Government of Kabankalan
          </div>
          <div style="font-size: 11px; color: #64748b; line-height: 1.5;">
            Office of the City Mayor · CitiVoice Governance Network<br/>
            This is an automated official executive transmission. Confidential & Privileged.
          </div>
        </div>

      </div>
    </div>
  `;

  await sendEmail(targetEmail, subject, htmlBody);
  console.log(`🏛️ [APPROVED NOTICE DISPATCHED] Emailed ${deptName} at ${targetEmail} for concern #${concern.id}`);
};

/**
 * Unified command to fire database, socket, push, and email notifications to a user or room
 */
const dispatchSystemNotification = async ({
  userId,
  userObj,
  title,
  message,
  socketRoom,
  io,
  contextData = {},
  concernId = null,
}) => {
  const targetConcernId =
    concernId ||
    contextData?.concernId ||
    contextData?.concern_id ||
    (userObj && userObj.user_id ? userObj.id : null) ||
    (userObj && userObj.id && !userObj.email ? userObj.id : null);

  // 1. Database notification
  if (userId) {
    try {
      const { insertNotification } = require('../models/concern.model');
      await insertNotification(userId, title, message, targetConcernId);
    } catch (dbErr) {
      console.error('❌ Failed to insert DB notification:', dbErr.message);
    }
  }

  // 2. Real-time socket notification
  if (io && socketRoom) {
    try {
      io.to(socketRoom).emit('new_notification', {
        title,
        message,
        concern_id: targetConcernId,
        concernId: targetConcernId,
        ...contextData,
      });
    } catch (sockErr) {
      console.error('❌ Failed to emit socket notification:', sockErr.message);
    }
  }

  // 3. Push and Email notification
  if (userObj) {
    try {
      await notifyUser(userObj, title, message, message, targetConcernId);
    } catch (pushErr) {
      console.error('❌ Failed to send push/email notification:', pushErr.message);
    }
  }
};

module.exports = {
  sendEmail,
  notifyUser,
  notifyDepartmentOnApproval,
  dispatchSystemNotification,
};

