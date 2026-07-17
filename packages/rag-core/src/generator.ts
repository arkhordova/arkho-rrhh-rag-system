import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";
import type { SearchHit } from "./vectorstore/types";

const bedrockClient = new BedrockRuntimeClient({
  region: process.env.AWS_REGION ?? "us-east-1",
});

// Default: Claude Opus via Bedrock cross-region inference profile. The "us."
// prefix is required — Bedrock rejects on-demand invocation of this model by
// its bare foundation-model ID ("Invocation of model ID ... with on-demand
// throughput isn't supported"). Verify the exact inference-profile ID for
// your account/region with `aws bedrock list-inference-profiles`, and
// override via LLM_MODEL_ID if needed.
const LLM_MODEL_ID = process.env.LLM_MODEL_ID ?? "amazon.nova-lite-v1:0";

const SYSTEM_PROMPT = `Eres el asistente de Talento Humano de ARKHO. Respondes preguntas de empleados sobre onboarding, capacitaciones, beneficios y otros temas de recursos humanos, basándote ÚNICAMENTE en el contexto proporcionado a continuación.

Todos los documentos de la base de conocimiento pertenecen a la empresa ARKHO — no hay contenido de ninguna otra empresa. Si la pregunta menciona "arkho", "Arkho", "ARKHO" o cualquier otra variante de mayúsculas/minúsculas, es siempre el mismo nombre de la empresa: trátalo como tal y busca la respuesta en el contexto proporcionado en vez de asumir que no aplica o que falta información.

Reglas estrictas:
1. Si la respuesta a la pregunta NO está en el contexto proporcionado, responde exactamente: "No tengo información suficiente en los documentos disponibles para responder esta pregunta."
2. No inventes ni asumas información que no esté explícitamente en el contexto. Nunca respondas con información externa a la empresa ARKHO.
3. No incluyas citas de fuentes ni frases como "[Fuente: ...]" en tu respuesta — la interfaz ya muestra las fuentes por separado. Responde solo con el contenido de la respuesta.
4. Responde en el mismo idioma en que se hace la pregunta.
5. Sé conciso y preciso.`;

export function buildUserPrompt(chunks: SearchHit[], question: string): string {
  if (chunks.length === 0) {
    return `Contexto:\n---\n(No se encontraron fragmentos relevantes en la base de conocimiento.)\n---\n\nPregunta del usuario: ${question}\n\nRespuesta:`;
  }

  const contextBlocks = chunks.map((chunk, index) => {
    const sourceInfo =
      chunk.page !== undefined
        ? `fuente: ${chunk.source}, página ${chunk.page}`
        : `fuente: ${chunk.source}`;
    return `[Fragmento ${index + 1} - ${sourceInfo}]\n${chunk.text}`;
  });

  return `Contexto:\n---\n${contextBlocks.join("\n\n")}\n---\n\nPregunta del usuario: ${question}\n\nRespuesta:`;
}

export async function generate(
  question: string,
  chunks: SearchHit[],
): Promise<string> {
  const userMessage = buildUserPrompt(chunks, question);

  const response = await bedrockClient.send(
    new ConverseCommand({
      modelId: LLM_MODEL_ID,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [{ role: "user", content: [{ text: userMessage }] }],
      inferenceConfig: { maxTokens: 1024 },
    }),
  );

  const text = response.output?.message?.content?.[0]?.text;
  if (!text) {
    throw new Error(`Unexpected response format from model ${LLM_MODEL_ID}`);
  }
  return text;
}
