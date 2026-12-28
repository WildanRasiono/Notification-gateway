const PLACEHOLDER_REGEX = /\{\{([a-zA-Z0-9_]+)\}\}/g;

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export class TemplateValidationError extends Error {
  public readonly code = "MISSING_TEMPLATE_VARIABLES" as const;
  public readonly missingVariables: string[];

  constructor(missingVariables: string[], message?: string) {
    super(
      message ??
        `Missing required template variables: ${missingVariables.join(", ")}`,
    );
    this.name = "TemplateValidationError";
    this.missingVariables = missingVariables;
    Object.setPrototypeOf(this, TemplateValidationError.prototype);
  }
}

/**
 * Extracts unique variable names from `{{var_name}}` placeholders.
 */
export function extractTemplateVariables(template: string): string[] {
  const variables = new Set<string>();
  const regex = new RegExp(PLACEHOLDER_REGEX.source, "g");
  let match: RegExpExecArray | null;

  while ((match = regex.exec(template)) !== null) {
    variables.add(match[1]);
  }

  return Array.from(variables);
}

/**
 * Escapes HTML special characters (`&`, `<`, `>`, `"`, `'`).
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char]);
}

function renderTemplateString(
  template: string,
  variables: Record<string, string | number | boolean>,
  escapeValues: boolean,
): string {
  return template.replace(PLACEHOLDER_REGEX, (_match, key: string) => {
    const rawValue = String(variables[key]);
    return escapeValues ? escapeHtml(rawValue) : rawValue;
  });
}

export interface RenderTemplateContentParams {
  bodyTemplate: string;
  subjectTemplate?: string | null;
  htmlTemplate?: string | null;
  variables?: Record<string, string | number | boolean>;
}

export interface RenderedTemplateContent {
  message: string;
  subject?: string;
  html?: string;
}

/**
 * Validates and renders body, optional subject, and optional HTML templates.
 */
export function renderTemplateContent(
  params: RenderTemplateContentParams,
): RenderedTemplateContent {
  const { bodyTemplate, subjectTemplate, htmlTemplate, variables } = params;

  const requiredSet = new Set<string>(extractTemplateVariables(bodyTemplate));
  if (subjectTemplate != null) {
    for (const v of extractTemplateVariables(subjectTemplate)) {
      requiredSet.add(v);
    }
  }
  if (htmlTemplate != null) {
    for (const v of extractTemplateVariables(htmlTemplate)) {
      requiredSet.add(v);
    }
  }

  const missingVariables: string[] = [];
  for (const key of requiredSet) {
    if (
      !variables ||
      !Object.prototype.hasOwnProperty.call(variables, key) ||
      variables[key] === undefined ||
      variables[key] === null
    ) {
      missingVariables.push(key);
    }
  }

  if (missingVariables.length > 0) {
    throw new TemplateValidationError(missingVariables);
  }

  const resolvedVars = variables ?? {};
  const result: RenderedTemplateContent = {
    message: renderTemplateString(bodyTemplate, resolvedVars, false),
  };

  if (subjectTemplate != null) {
    result.subject = renderTemplateString(subjectTemplate, resolvedVars, false);
  }

  if (htmlTemplate != null) {
    result.html = renderTemplateString(htmlTemplate, resolvedVars, true);
  }

  return result;
}
