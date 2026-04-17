const jsExample = `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.ACG_VIRTUAL_KEY,
  baseURL: "http://localhost:8787/v1",
});

const response = await client.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "Explain hard caps in one sentence" }],
  max_tokens: 120,
}, {
  headers: {
    "X-ACG-User": "customer_123",
  },
});

console.log(response.choices[0]?.message?.content);`;

const pythonExample = `from openai import OpenAI

client = OpenAI(
    api_key="YOUR_ACG_VIRTUAL_KEY",
    base_url="http://localhost:8787/v1",
)

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "Say hello in 5 words"}],
    max_tokens=40,
    extra_headers={"X-ACG-User": "customer_123"},
)

print(resp.choices[0].message.content)`;

const signedExample = `import crypto from "node:crypto";

const userId = "customer_123";
const signature = crypto
  .createHmac("sha256", process.env.ACG_HMAC_SECRET)
  .update(userId)
  .digest("hex");

headers["X-ACG-User"] = userId;
headers["X-ACG-User-Sig"] = \`sha256=\${signature}\`;`;

export default function QuickstartPage() {
  return (
    <div className="quickstart-grid">
      <section className="panel">
        <h1>Quickstart</h1>
        <p>
          Point your SDK to the proxy base URL and use the virtual key as your API key. Hard caps are
          enforced inline before requests hit OpenAI or Anthropic.
        </p>
      </section>

      <section className="panel">
        <h2>JavaScript (OpenAI SDK)</h2>
        <pre>
          <code>{jsExample}</code>
        </pre>
      </section>

      <section className="panel">
        <h2>Python</h2>
        <pre>
          <code>{pythonExample}</code>
        </pre>
      </section>

      <section className="panel">
        <h2>Signed identity mode</h2>
        <p>
          To prevent user ID spoofing when a virtual key leaks, sign <code>X-ACG-User</code> with your
          workspace HMAC secret and pass <code>X-ACG-User-Sig</code>.
        </p>
        <pre>
          <code>{signedExample}</code>
        </pre>
      </section>
    </div>
  );
}
