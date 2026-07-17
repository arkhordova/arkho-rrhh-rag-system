# ARKHO Talento Humano — Asistente RAG de RRHH

Asistente interno de Recursos Humanos para ARKHO: los empleados consultan onboarding, capacitaciones
y beneficios vía un **chat web** o vía **MCP**; el equipo de Talento Humano carga **PDFs y URLs**
desde una **consola de administración**. El asistente responde únicamente con la información cargada.

Para arquitectura, decisiones de diseño y trade-offs, ver [`docs/PROJECT.md`](docs/PROJECT.md).
Para la hoja de ruta por fases, ver [`docs/PLAN.md`](docs/PLAN.md). Este README es la guía práctica
de instalación, desarrollo y despliegue.

## Estructura del monorepo (npm workspaces)

```txt
rag-cdk/
├── Infraestructura/       # CDK (stack TalentoHumanoCore): S3, OpenSearch Serverless, DynamoDB,
│                          # Lambdas (ingest/chat/admin/mcp), HTTP APIs, IAM
├── apps/
│   ├── chat/              # Astro (SSG) + island Preact — chat de RRHH
│   └── admin/             # Astro (SSG) + island Preact — consola de administración
├── packages/
│   ├── rag-core/          # Lógica RAG compartida: chunker, embedder, generator, VectorStore
│   └── design-tokens/     # Paleta verde + tipografía (CSS custom properties)
└── docs/                  # PROJECT.md (arquitectura), PLAN.md (fases)
```

El servidor MCP (`search_hr_knowledge`, solo retrieval; el cliente MCP genera la respuesta) es una
Lambda + HTTP API más dentro de `Infraestructura/` (`talentohumano-mcp`), no un workspace aparte —
ver la sección "Servidor MCP (Lambda + API Gateway)" en [`docs/PROJECT.md`](docs/PROJECT.md).

## Requisitos previos

1. **Node.js 20+** y **npm 10+**.
2. **AWS CLI** configurado con credenciales (`aws configure` o `aws sso login`).
3. **CDK bootstrapped** en la cuenta/región destino (una vez):

   ```bash
   npx cdk bootstrap aws://TU_CUENTA/TU_REGION
   ```

4. **Acceso a modelos de Bedrock habilitado** (una vez, por cuenta/región): Consola AWS → Bedrock →
   Model access → habilitar **Amazon Titan Text Embeddings V2** y **Claude** (Sonnet vía perfil de
   inferencia `us.anthropic.claude-sonnet-...`; verificar el ID exacto con
   `aws bedrock list-inference-profiles`).

## Instalación

```bash
npm install
```

Instala todos los workspaces de una vez (Infraestructura, ambas apps, rag-core, design-tokens).

## Desarrollo local

| Workspace | Comando | Qué hace |
|---|---|---|
| `Infraestructura` | `npm run synth --workspace @talentohumano/infra` | Sintetiza el CloudFormation sin desplegar |
| `Infraestructura` | `npm test --workspace @talentohumano/infra` | Tests de aserción CDK |
| `packages/rag-core` | `npm test --workspace @talentohumano/rag-core` | Tests unitarios (chunker, prompt builder, vectorstore, HTML parser) |
| `apps/chat` | `npm run dev --workspace @talentohumano/chat` | Dev server de Astro (`http://localhost:4321`) |
| `apps/admin` | `npm run dev --workspace @talentohumano/admin` | Dev server de Astro (`http://localhost:4321`) |

Para correr **todos** los tests del monorepo: `npm test` desde la raíz.

Las apps web necesitan un `.env` local con la URL de su API (ver `apps/chat/.env.example` y
`apps/admin/.env.example`) para hablar con un backend ya desplegado.

## Despliegue

```bash
npm run deploy --workspace @talentohumano/infra
# equivalente: cd Infraestructura && npx cdk deploy --all
```

La primera vez tarda 10–15 minutos (la colección de OpenSearch Serverless es lenta de crear).

Al terminar, `cdk deploy` imprime los `CfnOutput`: `ChatApiUrl`, `AdminApiUrl`, `McpApiUrl`/`McpEndpoint`,
`DocumentsBucketName`, `OpenSearchEndpoint`, `DocumentsTableName`. Usa `ChatApiUrl`/`AdminApiUrl` como
`PUBLIC_CHAT_API_URL`/`PUBLIC_ADMIN_API_URL` al construir las apps web (ver `apps/*/amplify.yml` para
el flujo en Amplify Hosting).

### Variables de entorno de configuración del stack (`Infraestructura`)

Se leen en `bin/talentohumano.ts` antes de `cdk deploy`/`synth`:

| Variable | Default | Efecto |
|---|---|---|
| `ENVIRONMENT` | `dev` | `prod` retiene el bucket S3, la colección OpenSearch y la tabla DynamoDB al destruir el stack (`dev` los borra). |
| `CORS_ALLOWED_ORIGINS` | `*` (todos) | Lista separada por comas de orígenes permitidos en las APIs de chat/admin y en el CORS del bucket. Poner los dominios de Amplify una vez desplegadas las apps. |

Ejemplo para producción:

```bash
ENVIRONMENT=prod \
CORS_ALLOWED_ORIGINS="https://chat.ejemplo.amplifyapp.com,https://admin.ejemplo.amplifyapp.com" \
npm run deploy --workspace @talentohumano/infra
```

### Variables de entorno de runtime (Lambdas, ya wireadas por CDK)

| Variable | Default | Lambda(s) |
|---|---|---|
| `OPENSEARCH_ENDPOINT` | (requerido) | ingest, chat, admin, mcp |
| `OPENSEARCH_INDEX` | `talentohumano-docs` | ingest, chat, admin, mcp |
| `EMBEDDING_MODEL_ID` | `amazon.titan-embed-text-v2:0` | ingest, chat, mcp |
| `LLM_MODEL_ID` | `us.anthropic.claude-sonnet-4-5-20250929-v1:0` | chat (**no** mcp — el MCP nunca genera) |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | `800` / `100` | ingest |
| `TOP_K` | `5` | chat |
| `DOCUMENTS_TABLE_NAME`, `DOCUMENTS_BUCKET_NAME`, `INGEST_FUNCTION_NAME` | (inyectadas por CDK) | admin |

## Cómo cargar documentos

**Vía consola de administración** (`apps/admin`, recomendado): subir PDF (con barra de progreso) o
enviar una URL. La tabla de documentos muestra el estado (`Pendiente`→`Indexando`→`Indexado`/`Falló`)
con polling automático.

**Vía S3 directo** (compatible, sin tracking de estado en la tabla): subir un `.md`/`.pdf` a la raíz
del bucket dispara la ingesta igual, pero no queda asociado a una fila en `talentohumano-documents`
(no se muestra en la consola). Útil para pruebas rápidas:

```bash
aws s3 cp mi-documento.pdf s3://$(aws cloudformation describe-stacks \
  --stack-name TalentoHumanoCore --query "Stacks[0].Outputs[?OutputKey=='DocumentsBucketName'].OutputValue" \
  --output text)/
```

## Cómo consultar

**Vía chat web** (`apps/chat`) — la forma normal de uso.

**Vía curl:**

```bash
curl -X POST "$CHAT_API_URL/query" \
  -H "Content-Type: application/json" \
  -d '{"question": "¿Cuántos días de inducción tengo?"}'
```

**Vía MCP** (Claude Desktop, Claude.ai, Claude Code, o cualquier cliente MCP HTTP) — no requiere
instalar nada ni credenciales AWS locales, la Lambda usa su propio rol IAM. Solo expone el tool
`search_hr_knowledge` (retrieval crudo); la respuesta en lenguaje natural la redacta el modelo del
cliente MCP, no Bedrock.

1. **Obtené el endpoint** (output `McpEndpoint` del `cdk deploy`, o consultalo después):

   ```bash
   MCP_ENDPOINT=$(aws cloudformation describe-stacks --stack-name TalentoHumanoCore \
     --query "Stacks[0].Outputs[?OutputKey=='McpEndpoint'].OutputValue" --output text)
   ```

2. **Probalo con `curl`** (sin necesitar un `initialize` previo — el servidor es stateless):

   ```bash
   curl -X POST "$MCP_ENDPOINT" \
     -H "Content-Type: application/json" \
     -H "Accept: application/json, text/event-stream" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_hr_knowledge","arguments":{"query":"beneficios"}}}'
   ```

   Devuelve un JSON-RPC con los fragmentos crudos (texto + fuente + página) en `result.content[0].text`.

3. **Conectalo a un cliente MCP real:**
   - **Claude Code:** `claude mcp add --transport http talentohumano "$MCP_ENDPOINT"`
   - **Claude Desktop / Claude.ai:** Ajustes → Conectores (Connectors) → Agregar conector personalizado
     (Add custom connector) → pegar `$MCP_ENDPOINT` como URL del servidor. La ruta exacta del menú
     puede variar según la versión de la app — buscar "custom connector" / "remote MCP server" en
     Ajustes si no coincide.
   - Cualquier otro cliente MCP que soporte transporte **Streamable HTTP**: mismo endpoint, mismo tool.

⚠️ **Sin autenticación:** cualquiera con la URL de `$MCP_ENDPOINT` puede consultar toda la base de
conocimiento y generar gasto de Bedrock (solo embeddings). No compartir el endpoint fuera del equipo
de RRHH hasta implementar alguna mitigación — ver "Riesgos de seguridad" en
[`docs/PROJECT.md`](docs/PROJECT.md) y el checklist de `docs/NEXT_STEPS.md`.

## Testing

```bash
npm test                                              # todo el monorepo
npm test --workspace @talentohumano/infra             # tests de aserción CDK
npm test --workspace @talentohumano/rag-core          # chunker, prompt builder, vectorstore, HTML
npx astro check --root apps/chat                      # type-check de la app de chat
npx astro check --root apps/admin                     # type-check de la consola admin
```

## Costos y seguridad

Ver las secciones "Costos" y "Riesgos de seguridad (sin login)" en
[`docs/PROJECT.md`](docs/PROJECT.md) — resumen: OpenSearch Serverless domina el costo (~$345/mes,
piso fijo); las APIs de administración y del MCP no tienen autenticación todavía (riesgo aceptado y
documentado).

## Destruir / limpiar

```bash
npm run destroy --workspace @talentohumano/infra
```

⚠️ En `ENVIRONMENT=dev` (default) esto borra el bucket S3, la colección OpenSearch y la tabla
DynamoDB, incluido su contenido. En `ENVIRONMENT=prod` esos tres recursos se retienen.
