export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiProvider {
  complete(messages: AiMessage[]): Promise<string>;
}

export interface AiProviderConfig {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
}

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly publicMessage: string,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export class OpenAiCompatibleProvider implements AiProvider {
  constructor(
    private readonly config: AiProviderConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async complete(messages: AiMessage[]): Promise<string> {
    if (this.config.provider !== 'openai-compatible') {
      throw new AiProviderError(
        'Unsupported AI provider configured.',
        'O provedor de IA configurado não é compatível.',
      );
    }

    if (!this.config.apiKey || !this.config.model || !this.config.baseUrl) {
      throw new AiProviderError(
        'AI provider credentials or model are missing.',
        'Configure AI_API_KEY, AI_MODEL e AI_BASE_URL (ou AI_API_URL) no arquivo .env.local.',
      );
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const baseUrl = this.config.baseUrl.replace(/\/+$/, '');
      const response = await this.fetcher(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: this.config.model,
          messages,
          temperature: 0.8,
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new AiProviderError(
          `AI provider returned HTTP ${response.status}.`,
          'O Mestre IA está indisponível no momento. Tente novamente.',
        );
      }

      const body: unknown = await response.json();
      const content = readCompletionContent(body);
      if (!content) {
        throw new AiProviderError(
          'AI provider response did not contain message content.',
          'O Mestre IA retornou uma resposta vazia. Tente novamente.',
        );
      }

      return content;
    } catch (error) {
      if (error instanceof AiProviderError) {
        throw error;
      }

      if (controller.signal.aborted) {
        throw new AiProviderError(
          'AI provider request timed out.',
          'O Mestre IA demorou para responder. Tente novamente.',
        );
      }

      throw new AiProviderError(
        error instanceof Error ? error.name : 'Unknown provider error.',
        'O Mestre IA está indisponível no momento. Tente novamente.',
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function createAiProviderFromEnvironment(): AiProvider {
  const configuredTimeout = Number(process.env.AI_TIMEOUT_MS ?? 30000);
  const timeoutMs =
    Number.isInteger(configuredTimeout) && configuredTimeout >= 1000
      ? Math.min(configuredTimeout, 120000)
      : 30000;

  return new OpenAiCompatibleProvider({
    provider: process.env.AI_PROVIDER ?? 'openai-compatible',
    model: process.env.AI_MODEL ?? '',
    apiKey: process.env.AI_API_KEY ?? '',
    baseUrl:
      process.env.AI_BASE_URL ||
      process.env.AI_API_URL ||
      'https://api.openai.com/v1',
    timeoutMs,
  });
}

function readCompletionContent(value: unknown): string | undefined {
  if (!isRecord(value) || !Array.isArray(value.choices)) {
    return undefined;
  }

  const firstChoice = value.choices[0];
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
    return undefined;
  }

  return typeof firstChoice.message.content === 'string'
    ? firstChoice.message.content
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
