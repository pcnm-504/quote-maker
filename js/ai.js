// Turns typed or spoken item text into edits on the current quote, using Claude.
// Runs straight from the browser with the user's own API key.
import { Anthropic } from './vendor/anthropic.js';

const OP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ops', 'questions', 'reply'],
  properties: {
    ops: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['op', 'line', 'product_id', 'name', 'qty', 'unit_price', 'heard_as'],
        properties: {
          op: { type: 'string', enum: ['add', 'update', 'remove'] },
          line: { type: 'integer', description: 'Line number of an existing quote line for update/remove; 0 for add.' },
          product_id: { type: 'string', description: 'Catalog id if matched, empty string if this is a new product not in the catalog.' },
          name: { type: 'string', description: 'Catalog name if matched; otherwise a clean item name in English letters.' },
          qty: { type: 'number', description: 'Quantity. For update, -1 means leave unchanged.' },
          unit_price: { type: 'number', description: 'Only a price the user actually said. -1 means none was said (use standard price / leave unchanged).' },
          heard_as: { type: 'string', description: 'The words the user used for this item, as written.' },
        },
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['heard_as', 'question', 'options', 'qty', 'unit_price'],
        properties: {
          heard_as: { type: 'string' },
          question: { type: 'string', description: 'Short question in simple English.' },
          options: { type: 'array', items: { type: 'string' }, description: 'Catalog product ids that could match (2 to 5).' },
          qty: { type: 'number' },
          unit_price: { type: 'number', description: 'Price the user said, or -1.' },
        },
      },
    },
    reply: { type: 'string', description: 'One short sentence summarising what changed, in simple English.' },
  },
};

const SYSTEM = `You help a small business in India (Gujarat) build price quotes on a phone.
The user types or dictates items. Input may be English, Gujarati script (ગુજરાતી), or Gujarati written in English letters ("be kilo", "pachaas rupiya", "das nang"), or a mix. Speech-to-text may mangle words, so match by meaning and sound, not only spelling.

You get the product catalog, the current quote lines, and the user's new message. Reply ONLY with edits as JSON matching the schema.

Rules:
- Match each mentioned item to the catalog by name, aliases, spelling mistakes, transliteration and sound. Use the catalog id and the catalog name.
- If an item clearly matches one catalog product, use op "add" (or "update" if the message changes an existing line).
- If it could be two or more catalog products and you cannot tell which, do NOT add it. Put it in "questions" with the candidate product ids as options.
- If it matches nothing in the catalog, add it with product_id "" (a new product). Give it a clean, short name in English letters (transliterate Gujarati script).
- Quantities: understand Gujarati number words (ek 1, be 2, tran 3, char 4, panch 5, chha 6, saat 7, aath 8, nav 9, das 10, vees 20, pachees 25, trees 30, chaalees 40, pachaas 50, so 100, base 200, hajaar 1000, dodh 1.5, adhi 0.5) and Gujarati digits (૦-૯). No quantity said means 1 for a new line.
- Prices: set unit_price ONLY when the user said a price for that item ("at 450", "450 rupiya", "450 ma", "rate 450", "make X 450"). Otherwise -1. Never invent or copy the catalog price yourself.
- Conversational edits refer to existing lines: "make pipe 450" is an update of the pipe line's unit_price; "pipe 20 kar" / "make it 20 pieces" changes qty; "remove/kadhi nakh/cancel X" is a remove. Use the line number shown. For update, use -1 for fields that do not change, and repeat the line's product_id and name.
- Never touch lines the user did not mention.
- If the message has nothing to do with items, return no ops and explain in reply.`;

function catalogText(products) {
  if (!products.length) return 'CATALOG: (empty)';
  return 'CATALOG (id | name | standard price | aliases):\n' +
    products.map((p) => `${p.id} | ${p.name} | ${p.price} | ${(p.aliases || []).join(', ')}`).join('\n');
}

function linesText(items) {
  if (!items.length) return 'CURRENT QUOTE LINES: (none yet)';
  return 'CURRENT QUOTE LINES (line | product_id | name | qty | unit price):\n' +
    items.map((it, i) => `${i + 1} | ${it.productId || ''} | ${it.name} | ${it.qty} | ${it.unitPrice}`).join('\n');
}

export async function interpret({ apiKey, model, products, items, message }) {
  if (!apiKey) throw new Error('Add your Anthropic API key in Settings first.');
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 60000 });
  let response;
  try {
    response = await client.messages.create({
      model: model || 'claude-haiku-5-5',
      max_tokens: 8000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: OP_SCHEMA } },
      system: [
        { type: 'text', text: SYSTEM },
        { type: 'text', text: catalogText(products), cache_control: { type: 'ephemeral' } },
      ],
      messages: [{ role: 'user', content: `${linesText(items)}\n\nUSER MESSAGE:\n${message}` }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('The API key was rejected. Check it in Settings.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Too many requests right now. Wait a moment and try again.');
    if (e instanceof Anthropic.APIConnectionError) throw new Error('No connection to Claude. Check the internet and try again.');
    if (e instanceof Anthropic.APIError) throw new Error(`Claude error (${e.status ?? '?'}): ${e.message}`);
    throw e;
  }
  if (response.stop_reason === 'refusal') throw new Error('Claude declined this request. Try rephrasing it.');
  if (response.stop_reason === 'max_tokens') throw new Error('That was too long to process in one go. Try fewer items at a time.');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Could not read Claude\'s answer. Try again.'); }
  return { ops: data.ops || [], questions: data.questions || [], reply: data.reply || '' };
}

// Quick check that a key works (tiny request).
export async function testKey(apiKey, model) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 0, timeout: 30000 });
  await client.messages.create({
    model: model || 'claude-haiku-5-5',
    max_tokens: 512,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'Reply with OK.' }],
  });
  return true;
}
