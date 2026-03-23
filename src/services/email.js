const nodemailer = require('nodemailer');

// Brevo SMTP — completează în .env:
// BREVO_SMTP_HOST=smtp-relay.brevo.com
// BREVO_SMTP_PORT=587
// BREVO_SMTP_USER=your@email.ro
// BREVO_SMTP_PASS=your_brevo_smtp_key
// EMAIL_FROM_NAME=LexHub
// EMAIL_FROM_ADDR=noreply@lexhub.ro

const transporter = nodemailer.createTransport({
  host: process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com',
  port: parseInt(process.env.BREVO_SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.BREVO_SMTP_USER,
    pass: process.env.BREVO_SMTP_PASS,
  },
});

const FROM = `"${process.env.EMAIL_FROM_NAME || 'LexHub'}" <${process.env.EMAIL_FROM_ADDR || 'noreply@lexhub.ro'}>`;
const BASE_URL = process.env.FRONTEND_URL || 'https://lexhub.ro';

// ── Wrapper de trimitere ──────────────────────────────────────
async function send({ to, subject, html }) {
  if (!process.env.BREVO_SMTP_USER) {
    console.log(`[EMAIL MOCK] To: ${to} | Subject: ${subject}`);
    return;
  }
  await transporter.sendMail({ from: FROM, to, subject, html });
}

// ── Layout de bază ───────────────────────────────────────────
function layout(title, body) {
  return `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f7f4ee;font-family:'DM Sans',Arial,sans-serif">
<div style="max-width:580px;margin:40px auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid rgba(184,146,42,0.15)">
  <div style="background:#0f0e0c;padding:24px 32px;display:flex;align-items:center">
    <span style="font-family:Georgia,serif;font-size:22px;font-weight:700;color:#f7f4ee">Lex<span style="color:#b8922a">Hub</span></span>
  </div>
  <div style="padding:32px">
    <h2 style="margin:0 0 16px;font-family:Georgia,serif;font-size:20px;color:#0f0e0c">${title}</h2>
    ${body}
  </div>
  <div style="background:#f7f4ee;padding:16px 32px;text-align:center;font-size:12px;color:#8a8778;border-top:1px solid rgba(184,146,42,0.1)">
    LexHub · Consultanță Juridică, Financiară &amp; HR · <a href="${BASE_URL}" style="color:#b8922a;text-decoration:none">lexhub.ro</a>
  </div>
</div></body></html>`;
}

function btn(text, url) {
  return `<a href="${url}" style="display:inline-block;margin:20px 0 8px;padding:12px 28px;background:#1a5c52;color:#fff;text-decoration:none;border-radius:6px;font-size:15px;font-weight:500">${text}</a>`;
}

function info(label, value) {
  return `<div style="margin-bottom:8px;font-size:14px"><span style="color:#8a8778">${label}:</span> <strong style="color:#0f0e0c">${value}</strong></div>`;
}

// ═══════════════════════════════════════════════════════════════
// TEMPLATE-URI EMAIL
// ═══════════════════════════════════════════════════════════════

// 1. Cerere depusă — client
async function cerereDepusa({ to, clientName, requestId, subject, domain }) {
  const domainLabel = { juridic: 'Juridic ⚖️', financiar: 'Financiar 📊', hr: 'HR / Muncă 👥' }[domain] || domain;
  await send({
    to,
    subject: `Cererea ta a fost înregistrată — ${subject}`,
    html: layout('Cererea ta a fost înregistrată', `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${clientName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Cererea ta de consultanță a fost primită și înregistrată în platforma LexHub. Un consultant va fi alocat în cel mai scurt timp.</p>
      <div style="background:#f7f4ee;border-radius:8px;padding:16px;margin:20px 0">
        ${info('Subiect', subject)}
        ${info('Domeniu', domainLabel)}
        ${info('ID cerere', `#${requestId.split('-')[0].toUpperCase()}`)}
      </div>
      <p style="color:#8a8778;font-size:13px">Vei primi un email de confirmare când un consultant va prelua cererea. Termenul mediu de alocare este de <strong>24–48 de ore lucrătoare</strong>.</p>
      ${btn('Vezi cererea în dashboard', `${BASE_URL}/dashboard?request=${requestId}`)}
    `),
  });
}

// 2. Cerere alocată — client (consultant alocat)
async function cerereAlocata({ to, clientName, consultantName, consultantSpec, requestId, subject }) {
  await send({
    to,
    subject: `Consultant alocat pentru cererea ta — ${subject}`,
    html: layout('Consultant alocat cererii tale', `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${clientName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Cererea ta a fost alocată consultantului <strong>${consultantName}</strong> care te va contacta în curând.</p>
      <div style="background:#e4f0ee;border-radius:8px;padding:16px;margin:20px 0;border-left:4px solid #1a5c52">
        ${info('Consultant', consultantName)}
        ${info('Specializare', consultantSpec)}
        ${info('Subiect cerere', subject)}
      </div>
      <p style="color:#8a8778;font-size:13px">Poți trimite mesaje consultantului direct din dashboard-ul tău.</p>
      ${btn('Deschide conversația', `${BASE_URL}/dashboard?request=${requestId}`)}
    `),
  });
}

// 3. Cerere alocată — consultant (notificare nouă cerere)
async function notificareConsultant({ to, consultantName, clientName, requestId, subject, domain, description }) {
  const domainLabel = { juridic: 'Juridic ⚖️', financiar: 'Financiar 📊', hr: 'HR / Muncă 👥' }[domain] || domain;
  await send({
    to,
    subject: `Cerere nouă alocată — ${subject}`,
    html: layout('Ai primit o nouă cerere de consultanță', `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${consultantName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">O nouă cerere de consultanță ți-a fost alocată și necesită confirmarea ta.</p>
      <div style="background:#f7f4ee;border-radius:8px;padding:16px;margin:20px 0">
        ${info('Client', clientName)}
        ${info('Domeniu', domainLabel)}
        ${info('Subiect', subject)}
        <div style="margin-top:12px;padding-top:12px;border-top:1px solid rgba(0,0,0,0.08);font-size:13px;color:#3d3b35;line-height:1.6">
          <div style="color:#8a8778;margin-bottom:4px">Descriere:</div>
          ${description.substring(0, 300)}${description.length > 300 ? '...' : ''}
        </div>
      </div>
      <p style="color:#8a8778;font-size:13px">Te rugăm să confirmi sau să refuzi cererea în termen de <strong>24 de ore</strong>.</p>
      ${btn('Confirmă sau refuză cererea', `${BASE_URL}/consultant?request=${requestId}`)}
    `),
  });
}

// 4. Cerere confirmată — client
async function cerereConfirmata({ to, clientName, consultantName, requestId, subject }) {
  await send({
    to,
    subject: `Consultanță confirmată — ${subject}`,
    html: layout('Consultanța ta a fost confirmată', `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${clientName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65"><strong>${consultantName}</strong> a confirmat cererea ta și vei fi contactat în curând pentru a stabili detaliile consultanței.</p>
      ${btn('Deschide conversația', `${BASE_URL}/dashboard?request=${requestId}`)}
    `),
  });
}

// 5. Mesaj nou — notificare
async function mesajNou({ to, recipientName, senderName, requestSubject, requestId }) {
  await send({
    to,
    subject: `Mesaj nou de la ${senderName} — ${requestSubject}`,
    html: layout(`Mesaj nou de la ${senderName}`, `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${recipientName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Ai primit un mesaj nou de la <strong>${senderName}</strong> în cadrul cererii <em>${requestSubject}</em>.</p>
      ${btn('Citește mesajul', `${BASE_URL}/dashboard?request=${requestId}`)}
    `),
  });
}

// 6. Cerere finalizată — client (cu invitație recenzie)
async function cerereFinalizata({ to, clientName, consultantName, requestId, subject }) {
  await send({
    to,
    subject: `Consultanță finalizată — ${subject}`,
    html: layout('Consultanța a fost finalizată', `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${clientName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Consultanța cu <strong>${consultantName}</strong> pentru cererea <em>${subject}</em> a fost marcată ca finalizată.</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Documentele și recomandările sunt disponibile în dashboard-ul tău.</p>
      <div style="background:#f5edd8;border-radius:8px;padding:16px;margin:20px 0;border-left:4px solid #b8922a">
        <p style="margin:0;font-size:14px;color:#7a5a1a"><strong>Lasă o recenzie!</strong> Feedback-ul tău ajută alți clienți să aleagă consultanții potriviți.</p>
      </div>
      ${btn('Lasă o recenzie', `${BASE_URL}/dashboard?request=${requestId}&review=true`)}
    `),
  });
}

// 7. Plată confirmată
async function platitaConfirmata({ to, clientName, amount, currency, invoiceUrl, requestId, subject }) {
  await send({
    to,
    subject: `Plată confirmată — ${subject}`,
    html: layout('Plată confirmată', `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${clientName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Plata pentru consultanța <em>${subject}</em> a fost procesată cu succes.</p>
      <div style="background:#f7f4ee;border-radius:8px;padding:16px;margin:20px 0">
        ${info('Suma achitată', `${amount} ${currency}`)}
        ${info('Serviciu', subject)}
      </div>
      ${invoiceUrl ? btn('Descarcă factura', invoiceUrl) : ''}
      ${btn('Vezi cererea', `${BASE_URL}/dashboard?request=${requestId}`)}
    `),
  });
}

// 8. Cont aprobat consultant
async function contAprobat({ to, consultantName }) {
  await send({
    to,
    subject: 'Contul tău de consultant LexHub a fost aprobat',
    html: layout('Contul tău a fost aprobat!', `
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Bună ziua, <strong>${consultantName}</strong>!</p>
      <p style="color:#3d3b35;font-size:15px;line-height:1.65">Profilul tău de consultant pe platforma LexHub a fost verificat și aprobat. Poți începe să primești cereri imediat.</p>
      <div style="background:#e4f0ee;border-radius:8px;padding:16px;margin:20px 0;border-left:4px solid #1a5c52">
        <p style="margin:0;font-size:14px;color:#1a5c52">Asigură-te că profilul tău este complet — bio, specializare și tarif orar — pentru a atrage clienți.</p>
      </div>
      ${btn('Accesează portalul de consultant', `${BASE_URL}/consultant`)}
    `),
  });
}

module.exports = {
  cerereDepusa,
  cerereAlocata,
  notificareConsultant,
  cerereConfirmata,
  mesajNou,
  cerereFinalizata,
  platitaConfirmata,
  contAprobat,
};
