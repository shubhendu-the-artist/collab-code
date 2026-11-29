This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Nemotron AI

The authenticated `POST /api/ai/chat` route proxies chat completions to NVIDIA
from the server, so `NVIDIA_API_KEY` is never sent to the browser. Configure
`NVIDIA_API_BASE_URL`, `NVIDIA_API_KEY`, and `NVIDIA_MODEL_ID` in `.env.local`;
the default model is `nvidia/nemotron-3-ultra-550b-a55b`. Request and timeout
configuration is also available through `AI_REQUEST_TIMEOUT_MS`.

The agent receives the selected project's file tools: it can list files, read
relevant source, and create or update files. File writes are saved automatically
and limited to users with file-management permission. Credential files and
common secret values are withheld from model context; the agent cannot delete
files or execute shell commands. The service sends conversation history and
streams the final response when supported. The
[NVIDIA NIM API reference](https://docs.nvidia.com/nim/large-language-models/latest/api-reference.html)
documents streaming and tool calling for NIM chat completions, but notes that
available features depend on the deployed model and inference engine. If the
provider explicitly rejects tool calling, the agent returns an error rather
than pretending to have inspected or changed files. If streaming is rejected,
the final response falls back to non-streaming mode.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
