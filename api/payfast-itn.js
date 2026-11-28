
const crypto = require("crypto");

const MERCHANT_ID =
  process.env.PAYFAST_MERCHANT_ID;

const PASSPHRASE =
  process.env.PAYFAST_PASSPHRASE || "";

const RESEND_API_KEY =
  process.env.RESEND_API_KEY;

const RESEND_FROM_EMAIL =
  process.env.RESEND_FROM_EMAIL;

const SINATRA_ORDER_EMAIL =
  process.env.SINATRA_ORDER_EMAIL;


// ======================================
// READ REQUEST BODY
// ======================================

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", chunk => {
      body += chunk.toString();
    });

    req.on("end", () => resolve(body));

    req.on("error", reject);
  });
}


// ======================================
// PARSE PAYFAST DATA
// ======================================

function parseForm(body) {
  const params = new URLSearchParams(body);
  const data = {};

  for (const [key, value] of params.entries()) {
    data[key] = value;
  }

  return data;
}


// ======================================
// PAYFAST SIGNATURE
// ======================================

function encodeValue(value) {
  return encodeURIComponent(String(value))
    .replace(/%20/g, "+")
    .replace(/!/g, "%21")
    .replace(/'/g, "%27")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\*/g, "%2A");
}


function createItnParameterString(data) {
  let output = "";

  for (const [key, value] of Object.entries(data)) {
    if (key === "signature") {
      break;
    }

    if (value !== "") {
      output +=
        `${key}=${encodeValue(value)}&`;
    }
  }

  return output.slice(0, -1);
}


function checkSignature(data) {
  if (!data.signature) {
    return false;
  }

  let parameterString =
    createItnParameterString(data);

  if (PASSPHRASE) {
    parameterString +=
      "&passphrase=" + encodeValue(PASSPHRASE);
  }

  const expectedSignature = crypto
    .createHash("md5")
    .update(parameterString)
    .digest("hex");

  return (
    expectedSignature === data.signature
  );
}


// ======================================
// VALIDATE WITH PAYFAST
// ======================================

async function validateWithPayFast(rawBody) {
  const response = await fetch(
    "https://www.payfast.co.za/eng/query/validate",
    {
      method: "POST",

      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded"
      },

      body: rawBody
    }
  );

  const result = await response.text();

  return result.trim() === "VALID";
}


// ======================================
// HTML SECURITY
// ======================================

function escapeHtml(value) {
  return String(value || "").replace(
    /[&<>"']/g,
    char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]
  );
}


// ======================================
// RESEND EMAIL FUNCTION
// ======================================

async function sendResendEmail({
  to,
  subject,
  html,
  idempotencyKey
}) {
  if (!RESEND_API_KEY) {
    throw new Error("Missing RESEND_API_KEY");
  }

  if (!RESEND_FROM_EMAIL) {
    throw new Error("Missing RESEND_FROM_EMAIL");
  }

  const response = await fetch(
    "https://api.resend.com/emails",
    {
      method: "POST",

      headers: {
        "Authorization":
          `Bearer ${RESEND_API_KEY}`,

        "Content-Type":
          "application/json",

        "Idempotency-Key":
          idempotencyKey
      },

      body: JSON.stringify({
        from: RESEND_FROM_EMAIL,
        to: [to],
        subject,
        html
      })
    }
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      `Resend error: ${JSON.stringify(result)}`
    );
  }

  return result;
}


// ======================================
// SEND CUSTOMER CONFIRMATION
// ======================================

async function sendCustomerEmail(data, orderId, amount) {
  const customerEmail =
    String(data.email_address || "").trim();

  if (!customerEmail) {
    console.log("No customer email supplied.");
    return;
  }

  const customerName = escapeHtml(
    `${data.name_first || ""} ${data.name_last || ""}`.trim()
  );

  const products = escapeHtml(
    data.item_description ||
    data.item_name ||
    "Sinatra Headwear order"
  );

  const html = `
    <div style="
      font-family: Arial, sans-serif;
      color: #111;
      max-width: 600px;
      margin: auto;
      padding: 25px;
    ">

      <h1 style="
        background: #000;
        color: #fff;
        padding: 25px;
        text-align: center;
        letter-spacing: 3px;
      ">
        SINATRA HEADWEAR
      </h1>

      <h2>Thank you for your order!</h2>

      <p>Hi ${customerName || "there"},</p>

      <p>
        Your payment has been successfully received.
        Your Sinatra Headwear order is confirmed.
      </p>

      <hr>

      <h3>ORDER DETAILS</h3>

      <p>
        <strong>Order number:</strong>
        ${escapeHtml(orderId)}
      </p>

      <p>
        <strong>Products:</strong>
        ${products}
      </p>

      <p>
        <strong>Amount paid:</strong>
        R${amount}
      </p>

      <hr>

      <p>
        Thank you for supporting Sinatra Headwear.
        We appreciate your purchase!
      </p>

      <p>
        <strong>SINATRA HEADWEAR</strong>
      </p>

      <p>
        sinatraheadwear.com
      </p>

    </div>
  `;

  return sendResendEmail({
    to: customerEmail,

    subject:
      `Order Confirmed | Sinatra Headwear #${orderId}`,

    html,

    idempotencyKey:
      `sinatra-customer-confirmation/${orderId}`
  });
}


// ======================================
// SEND BUSINESS NOTIFICATION
// ======================================

async function sendBusinessEmail(data, orderId, amount) {
  if (!SINATRA_ORDER_EMAIL) {
    console.log("No business notification email configured.");
    return;
  }

  const customerName = escapeHtml(
    `${data.name_first || ""} ${data.name_last || ""}`.trim()
  );

  const products = escapeHtml(
    data.item_description ||
    data.item_name ||
    "Sinatra Headwear order"
  );

  const html = `
    <div style="
      font-family: Arial, sans-serif;
      color: #111;
      max-width: 600px;
      margin: auto;
      padding: 25px;
    ">

      <h1>SINATRA HEADWEAR</h1>

      <h2>NEW PAID ORDER</h2>

      <hr>

      <h3>ORDER INFORMATION</h3>

      <p>
        <strong>Order number:</strong>
        ${escapeHtml(orderId)}
      </p>

      <p>
        <strong>PayFast ID:</strong>
        ${escapeHtml(data.pf_payment_id)}
      </p>

      <p>
        <strong>Customer:</strong>
        ${customerName}
      </p>

      <p>
        <strong>Email:</strong>
        ${escapeHtml(data.email_address)}
      </p>

      <p>
        <strong>Phone:</strong>
        ${escapeHtml(data.custom_str1)}
      </p>

      <hr>

      <h3>DELIVERY DETAILS</h3>

      <p>
        <strong>Address:</strong>
        ${escapeHtml(data.custom_str2)}
      </p>

      <p>
        <strong>Suburb / City:</strong>
        ${escapeHtml(data.custom_str3)}
      </p>

      <p>
        <strong>Province / Postal:</strong>
        ${escapeHtml(data.custom_str4)}
      </p>

      <hr>

      <h3>PRODUCTS</h3>

      <p>${products}</p>

      <p>
        <strong>Order totals:</strong>
        ${escapeHtml(data.custom_str5)}
      </p>

      <h2>PAID: R${amount}</h2>

      <p>
        This payment has been verified by PayFast.
      </p>

    </div>
  `;

  return sendResendEmail({
    to: SINATRA_ORDER_EMAIL,

    subject:
      `New Sinatra Order #${orderId}`,

    html,

    idempotencyKey:
      `sinatra-business-notification/${orderId}`
  });
}


// ======================================
// SEND BOTH EMAILS
// ======================================

async function sendOrderEmails(data, orderId, amount) {
  const tasks = [
    {
      name: "Customer confirmation",
      run: () => sendCustomerEmail(data, orderId, amount)
    },
    {
      name: "Business notification",
      run: () => sendBusinessEmail(data, orderId, amount)
    }
  ];

  for (const task of tasks) {
    try {
      await task.run();

      console.log(`${task.name} processed successfully.`);

    } catch (error) {
      console.error(
        `${task.name} failed:`,
        error.message
      );
    }
  }
}


// ======================================
// MAIN PAYFAST ITN HANDLER
// ======================================

module.exports = async function handler(req, res) {

  if (req.method !== "POST") {
    return res
      .status(405)
      .send("Method Not Allowed");
  }

  try {

    const rawBody = await readBody(req);

    if (!rawBody) {
      return res
        .status(400)
        .send("Empty Request");
    }

    const data = parseForm(rawBody);


    // LOG PAYMENT INFORMATION

    console.log(
      "LIVE PAYFAST ITN RECEIVED:",
      {
        order: data.m_payment_id,
        payment: data.pf_payment_id,
        status: data.payment_status,
        amount: data.amount_gross,
        item: data.item_name
      }
    );


    // CHECK MERCHANT ID

    if (
      String(data.merchant_id || "") !==
      String(MERCHANT_ID || "")
    ) {

      console.error("Invalid Merchant ID");

      return res
        .status(400)
        .send("Invalid Merchant ID");
    }


    // CHECK SIGNATURE

    if (!checkSignature(data)) {

      console.error("Invalid PayFast Signature");

      return res
        .status(400)
        .send("Invalid Signature");
    }


    // VALIDATE WITH PAYFAST

    const valid =
      await validateWithPayFast(rawBody);

    if (!valid) {

      console.error("PayFast validation failed");

      return res
        .status(400)
        .send("Validation Failed");
    }


    // CHECK PAYMENT STATUS

    if (data.payment_status !== "COMPLETE") {

      console.log(
        "Payment not complete:",
        data.payment_status
      );

      return res
        .status(200)
        .send("OK");
    }


    // VALIDATE PAYMENT AMOUNT

    const amountGross =
      Number(data.amount_gross);

    if (
      !Number.isFinite(amountGross) ||
      amountGross < 5
    ) {

      console.error(
        "Invalid amount:",
        data.amount_gross
      );

      return res
        .status(400)
        .send("Invalid Amount");
    }


    // PAYMENT VERIFIED

    console.log(
      "================================"
    );

    console.log(
      "LIVE SINATRA PAYMENT VERIFIED"
    );

    console.log("Order:", data.m_payment_id);

    console.log("PayFast ID:", data.pf_payment_id);

    console.log(
      "Customer:",
      data.name_first,
      data.name_last
    );

    console.log("Email:", data.email_address);

    console.log("Phone:", data.custom_str1);

    console.log("Address:", data.custom_str2);

    console.log("Suburb / City:", data.custom_str3);

    console.log("Province / Postal:", data.custom_str4);

    console.log("Order totals:", data.custom_str5);

    console.log("Products:", data.item_description);

    console.log("Amount Paid:", data.amount_gross);

    console.log(
      "================================"
    );


    // ==================================
    // SEND SINATRA ORDER EMAILS
    // ==================================

    const orderId = String(
      data.m_payment_id ||
      data.pf_payment_id ||
      "unknown"
    );

    const amount =
      amountGross.toFixed(2);

    await sendOrderEmails(
      data,
      orderId,
      amount
    );


    // ==================================
    // PAYFAST ACKNOWLEDGEMENT
    // ==================================

    return res
      .status(200)
      .send("OK");


  } catch (error) {

    console.error(
      "PayFast ITN error:",
      error
    );

    return res
      .status(500)
      .send("Server Error");
  }

};
