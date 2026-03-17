require("dotenv").config();

const express = require("express");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const OpenAI = require("openai");

const app = express();
const PORT = process.env.PORT || 3000;
const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";

const DATA_DIR = path.join(__dirname, "data");
const AVATARS_FILE = path.join(DATA_DIR, "avatars.json");
const DRAFTS_FILE = path.join(DATA_DIR, "drafts.json");

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function extractTextFromOpenAI(response) {
  if (!response) return "";
  if (typeof response.output_text === "string") return response.output_text.trim();
  if (!Array.isArray(response.output)) return "";

  return response.output
    .flatMap((item) => Array.isArray(item.content) ? item.content : [])
    .filter((part) => part.type === "output_text")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

async function ensureDataFiles() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  for (const filePath of [AVATARS_FILE, DRAFTS_FILE]) {
    try {
      await fs.access(filePath);
    } catch (_error) {
      await fs.writeFile(filePath, "[]\n", "utf8");
    }
  }
}

async function readJson(filePath) {
  const text = await fs.readFile(filePath, "utf8");
  return JSON.parse(text);
}

async function writeJson(filePath, value) {
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function askModel(prompt) {
  if (!openai) {
    throw new Error("OPENAI_API_KEY is missing in .env");
  }

  const response = await openai.responses.create({
    model: MODEL,
    max_output_tokens: 2000,
    temperature: 0.2,
    input: prompt,
  });

  return extractTextFromOpenAI(response);
}

function parseOutline(raw) {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^\d+[.)\-:]\s+/, "").replace(/^[-*]\s+/, "").trim())
    .filter(Boolean);
}

function normalizeOutline(outline) {
  if (Array.isArray(outline)) {
    return outline.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof outline === "string") {
    return parseOutline(outline);
  }
  return [];
}

function buildFaithfulnessMap(outline, draft) {
  const points = normalizeOutline(outline);
  const paragraphs = draft
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (!points.length) return [];

  const paragraphCount = Math.max(paragraphs.length, 1);
  return points.map((point, idx) => {
    const paragraphIndex = Math.min(
      paragraphCount,
      Math.floor((idx * paragraphCount) / points.length) + 1
    );

    return {
      pointIndex: idx + 1,
      paragraphIndex,
      point,
    };
  });
}

function parseJsonFromModel(text) {
  try {
    return JSON.parse(text);
  } catch (_error) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start !== -1 && end !== -1 && end > start) {
      return JSON.parse(text.slice(start, end + 1));
    }
    throw new Error("Model response was not valid JSON");
  }
}

app.get("/api/avatars", async (_req, res) => {
  const avatars = await readJson(AVATARS_FILE);
  res.json(avatars);
});

app.post("/api/avatars", async (req, res) => {
  const avatar = req.body;
  if (!avatar || !avatar.name || !String(avatar.name).trim()) {
    return res.status(400).json({ error: "Avatar name is required" });
  }

  const avatars = await readJson(AVATARS_FILE);
  const name = String(avatar.name).trim();
  const existingIndex = avatars.findIndex((item) => item.name === name);
  if (existingIndex >= 0) {
    avatars[existingIndex] = { ...avatars[existingIndex], ...avatar, name };
  } else {
    avatars.push({ ...avatar, name });
  }

  await writeJson(AVATARS_FILE, avatars);
  return res.status(201).json({ ok: true, avatar: { ...avatar, name } });
});

app.put("/api/avatars/:name", async (req, res) => {
  const oldName = req.params.name;
  const updates = req.body || {};
  const avatars = await readJson(AVATARS_FILE);
  const index = avatars.findIndex((item) => item.name === oldName);

  if (index === -1) {
    return res.status(404).json({ error: "Avatar not found" });
  }

  const updatedAvatar = {
    ...avatars[index],
    ...updates,
    name: String(updates.name || oldName).trim(),
  };

  avatars[index] = updatedAvatar;
  await writeJson(AVATARS_FILE, avatars);
  return res.json({ ok: true, avatar: updatedAvatar });
});

app.delete("/api/avatars/:name", async (req, res) => {
  const name = req.params.name;
  const avatars = await readJson(AVATARS_FILE);
  const next = avatars.filter((item) => item.name !== name);

  if (next.length === avatars.length) {
    return res.status(404).json({ error: "Avatar not found" });
  }

  await writeJson(AVATARS_FILE, next);
  return res.json({ ok: true });
});

app.post("/api/avatars/analyze", async (req, res) => {
  try {
    const { name, samples } = req.body;
    if (!samples || !String(samples).trim()) {
      return res.status(400).json({ error: "Samples are required" });
    }

    const prompt = `You are a writing style analyst. Given the sample texts below, extract a style profile as JSON with these fields:

{
  "name": ${JSON.stringify(name || "Custom Avatar")},
  "sentence_length": "short" | "medium" | "long",
  "vocabulary": "simple" | "moderate" | "advanced",
  "tone": "conversational" | "formal" | "provocative" | "dry",
  "paragraph_length": "1-2 sentences" | "3-4 sentences" | "5+",
  "rhetorical_patterns": [],
  "punctuation_habits": [],
  "recurring_phrases": [],
  "formatting": [],
  "avoid": []
}

Be precise. Only include patterns clearly present in multiple samples.
Do not invent patterns. If a field has no clear signal, use null.
Return JSON only.

<samples>
${samples}
</samples>`;

    const text = await askModel(prompt);
    const profile = parseJsonFromModel(text);
    return res.json(profile);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/extract", async (req, res) => {
  try {
    const { braindump } = req.body;
    if (!braindump || !String(braindump).trim()) {
      return res.status(400).json({ error: "Brain dump is required" });
    }

    const prompt = `You extract structure from a user's messy notes.
Return a numbered outline containing ONLY points the user already stated.
No added ideas, no examples, no interpretation.

Rules:
1) Keep original meaning exactly
2) Keep points concise
3) If a point is unclear, preserve it as unclear
4) Output only the numbered outline

<brain_dump>
${braindump}
</brain_dump>`;

    const rawOutline = await askModel(prompt);
    const outline = parseOutline(rawOutline);
    return res.json({ outline, rawOutline });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/draft", async (req, res) => {
  try {
    const {
      outline,
      format = "free-form",
      length = "medium",
      avatar = null,
      braindump = "",
    } = req.body;

    const cleanOutline = normalizeOutline(outline);
    if (!cleanOutline.length) {
      return res.status(400).json({ error: "Outline is required" });
    }

    const avatarBlock = avatar
      ? `## Writing Style\nApply this style profile strictly:\n${JSON.stringify(avatar, null, 2)}\n\nUse the sentence patterns, vocabulary level, and rhetorical patterns from the profile. The style is the ONLY thing you take from the avatar. Ideas come ONLY from the outline.`
      : "## Writing Style\nWrite in clear, direct prose. No filler. No corporate language.\nShort paragraphs. Active voice.";

    const prompt = `You are a ghostwriter. Your ONLY job is to express the user's ideas clearly. You must NEVER add new ideas, arguments, examples, or points that aren't in the outline.

## Rules
1. Every point in the outline must appear in the draft
2. No point NOT in the outline may appear in the draft
3. If a point is unclear, express it as-is - do not improve or expand the idea
4. Match the format and length requested

## Format: ${format}
## Length: ${length}

${avatarBlock}

## User's confirmed outline
${cleanOutline.map((point, idx) => `${idx + 1}. ${point}`).join("\n")}

Write the draft now.`;

    const draft = await askModel(prompt);
    const faithfulness = buildFaithfulnessMap(cleanOutline, draft);

    const drafts = await readJson(DRAFTS_FILE);
    const savedDraft = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      braindump,
      outline: cleanOutline,
      draft,
      avatar_used: avatar ? avatar.name || "custom" : null,
      format,
      length,
    };

    drafts.unshift(savedDraft);
    await writeJson(DRAFTS_FILE, drafts.slice(0, 200));

    return res.json({ draft, faithfulness, draftId: savedDraft.id });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post("/api/refine", async (req, res) => {
  try {
    const { outline, draft, action, sourceDraftId = null } = req.body;
    const cleanOutline = normalizeOutline(outline);

    if (!cleanOutline.length || !draft || !action) {
      return res.status(400).json({ error: "outline, draft, and action are required" });
    }

    const prompt = `Here is a draft and a refinement instruction. Apply the instruction to the draft. Do NOT add any new ideas. Do NOT remove any ideas from the original outline. Only change how they are expressed.

## Original outline (for faithfulness check)
${cleanOutline.map((point, idx) => `${idx + 1}. ${point}`).join("\n")}

## Current draft
${draft}

## Instruction: ${action}`;

    const refinedDraft = await askModel(prompt);
    const faithfulness = buildFaithfulnessMap(cleanOutline, refinedDraft);

    const drafts = await readJson(DRAFTS_FILE);
    const savedDraft = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      source_draft_id: sourceDraftId,
      outline: cleanOutline,
      draft: refinedDraft,
      avatar_used: null,
      format: "refined",
      length: null,
    };
    drafts.unshift(savedDraft);
    await writeJson(DRAFTS_FILE, drafts.slice(0, 200));

    return res.json({ draft: refinedDraft, faithfulness, draftId: savedDraft.id });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get("/api/drafts", async (_req, res) => {
  const drafts = await readJson(DRAFTS_FILE);
  res.json(drafts);
});

app.use((error, _req, res, _next) => {
  res.status(500).json({ error: error.message || "Unexpected server error" });
});

ensureDataFiles()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`GhostDraft running at http://localhost:${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Failed to initialize data files:", error);
    process.exit(1);
  });
