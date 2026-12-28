import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  extractTemplateVariables,
  renderTemplateContent,
  TemplateValidationError
} from "../src/core/services/template.service";

describe("Template Service", () => {
  it("extractTemplateVariables extracts unique variable names in order", () => {
    const vars = extractTemplateVariables(
      "Halo {{customer_name}}, kode OTP Anda {{otp_code}}. Jangan bagikan {{otp_code}} ke siapa pun ({{year_2026}})."
    );
    expect(vars).toEqual(["customer_name", "otp_code", "year_2026"]);
    expect(extractTemplateVariables("Pesan tanpa variabel")).toEqual([]);
  });

  it("escapeHtml escapes &, <, >, \", and '", () => {
    const raw = `<script>alert("xss" & 'test')</script>`;
    expect(escapeHtml(raw)).toBe(
      "&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;test&#39;)&lt;/script&gt;"
    );
  });

  it("renderTemplateContent renders body, subject, and html successfully", () => {
    const rendered = renderTemplateContent({
      bodyTemplate: "Halo {{name}}, tagihan #{{invoice_no}} lunas: {{paid}}.",
      subjectTemplate: "Invoice #{{invoice_no}} untuk {{name}}",
      htmlTemplate: "<p>Halo <strong>{{name}}</strong>, invoice #{{invoice_no}}.</p>",
      variables: {
        name: "Budi",
        invoice_no: 1024,
        paid: true
      }
    });

    expect(rendered).toEqual({
      message: "Halo Budi, tagihan #1024 lunas: true.",
      subject: "Invoice #1024 untuk Budi",
      html: "<p>Halo <strong>Budi</strong>, invoice #1024.</p>"
    });
  });

  it("renderTemplateContent throws TemplateValidationError when variables are missing", () => {
    expect(() =>
      renderTemplateContent({
        bodyTemplate: "Halo {{name}}, kode Anda {{code}}",
        subjectTemplate: "Subjek {{org}}",
        htmlTemplate: "<p>{{footer}}</p>",
        variables: { name: "Ani" }
      })
    ).toThrowError(TemplateValidationError);

    try {
      renderTemplateContent({
        bodyTemplate: "Halo {{name}}, kode Anda {{code}}",
        subjectTemplate: "Subjek {{org}}",
        variables: { name: "Ani" }
      });
    } catch (err) {
      expect(err).toBeInstanceOf(TemplateValidationError);
      const validationErr = err as TemplateValidationError;
      expect(validationErr.code).toBe("MISSING_TEMPLATE_VARIABLES");
      expect(validationErr.missingVariables).toEqual(["code", "org"]);
    }
  });

  it("renderTemplateContent escapes XSS payloads in html_template while keeping plain text unescaped", () => {
    const xssPayload = `<img src=x onerror="alert('xss')"> & <b>bold</b>`;
    const rendered = renderTemplateContent({
      bodyTemplate: "Pesan dari {{sender}}",
      subjectTemplate: "Info dari {{sender}}",
      htmlTemplate: "<div>Pengirim: {{sender}}</div>",
      variables: {
        sender: xssPayload
      }
    });

    expect(rendered.message).toBe(`Pesan dari ${xssPayload}`);
    expect(rendered.subject).toBe(`Info dari ${xssPayload}`);
    expect(rendered.html).toBe(
      "<div>Pengirim: &lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt; &amp; &lt;b&gt;bold&lt;/b&gt;</div>"
    );
  });
});
