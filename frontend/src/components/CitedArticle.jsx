import { useState } from "react";

function renderCitations(text, references) {
    return text.split(/(\[\d+\])/g).map((part, index) => {
        const match = part.match(/^\[(\d+)\]$/);
        if (!match) {
            return part;
        }

        const citationId = Number(match[1]);
        const reference = references.find(
            (item) => item.citation_id === citationId
        );
        if (!reference) {
            return part;
        }

        return (
            <a
                className="inline-citation"
                href={`#reference-${citationId}`}
                key={`${citationId}-${index}`}
                title={reference.source_title || reference.publisher || "Reference"}
            >
                {part}
            </a>
        );
    });
}

function richTextForPdf(text, references) {
    return text.split(/(\[\d+\])/g).map((part) => {
        const match = part.match(/^\[(\d+)\]$/);
        if (!match) {
            return part;
        }

        const reference = references.find(
            (item) => item.citation_id === Number(match[1])
        );
        return reference?.url
            ? { text: part, link: reference.url, color: "#1769aa" }
            : part;
    });
}

function safeFilename(title) {
    const slug = title
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 72);
    return `trustnews-${slug || "article"}.pdf`;
}

function buildPdfDefinition(article) {
    const content = [
        {
            text: richTextForPdf(article.title, article.references),
            style: "title",
        },
    ];

    if (article.summary) {
        content.push({ text: article.summary, style: "summary" });
    }

    for (const section of article.sections) {
        if (section.heading && section.heading !== "Introduction") {
            content.push({ text: section.heading, style: "heading" });
        }
        for (const paragraph of section.paragraphs) {
            content.push({
                text: richTextForPdf(paragraph, article.references),
                style: "paragraph",
            });
        }
    }

    if (article.edited_since_verification) {
        content.push({
            text: "Edited since verification: changes have not been reverified.",
            style: "notice",
        });
    }

    if (article.references.length) {
        content.push({ text: "References", style: "referencesHeading" });
        for (const reference of article.references) {
            const details = [
                reference.publisher,
                reference.publication_date,
                reference.evidence_ids.length
                    ? `Evidence ID: ${reference.evidence_ids.join(", ")}`
                    : "",
            ].filter(Boolean).join(" · ");
            const entry = [
                {
                    text: `[${reference.citation_id}] ${
                        reference.source_title || "Source details unavailable"
                    }`,
                    bold: true,
                },
            ];
            if (details) {
                entry.push({ text: `\n${details}` });
            }
            if (reference.url) {
                entry.push({
                    text: `\n${reference.url}`,
                    link: reference.url,
                    color: "#1769aa",
                });
            }
            content.push({ text: entry, style: "reference" });
        }
    }

    content.push({
        text: `Generated ${new Date(article.generated_at).toLocaleDateString()}`,
        style: "footer",
        margin: [0, 24, 0, 0],
    });

    return {
        info: {
            title: article.title,
            author: "TrustNews",
            subject: `Evidence-grounded article about ${article.query}`,
        },
        pageSize: "A4",
        pageMargins: [52, 56, 52, 56],
        content,
        defaultStyle: {
            font: "Roboto",
            fontSize: 10,
            color: "#20242a",
        },
        styles: {
            title: {
                fontSize: 24,
                bold: true,
                margin: [0, 0, 0, 16],
                color: "#111827",
            },
            summary: {
                fontSize: 12,
                color: "#4b5563",
                margin: [0, 0, 0, 22],
                lineHeight: 1.3,
            },
            heading: {
                fontSize: 15,
                bold: true,
                margin: [0, 18, 0, 8],
                color: "#111827",
                pageBreak: "avoid",
            },
            paragraph: {
                fontSize: 10,
                margin: [0, 0, 0, 11],
                lineHeight: 1.35,
            },
            referencesHeading: {
                fontSize: 17,
                bold: true,
                margin: [0, 26, 0, 12],
                pageBreak: "before",
            },
            reference: {
                fontSize: 9,
                margin: [0, 0, 0, 10],
                lineHeight: 1.2,
            },
            notice: {
                fontSize: 9,
                italics: true,
                color: "#8a4b08",
                margin: [0, 12, 0, 12],
            },
            footer: {
                fontSize: 8,
                color: "#6b7280",
            },
        },
    };
}

function CitedArticle({ article, onArticleChange }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(null);
    const [pdfError, setPdfError] = useState("");

    function startEditing() {
        setDraft({
            title: article.title,
            summary: article.summary,
            sections: article.sections.map((section) => ({
                ...section,
                paragraphs: [...section.paragraphs],
            })),
        });
        setPdfError("");
        setEditing(true);
    }

    function cancelEditing() {
        setDraft(null);
        setEditing(false);
    }

    function saveChanges() {
        onArticleChange({
            ...article,
            ...draft,
            edited_since_verification: true,
        });
        setDraft(null);
        setEditing(false);
    }

    function updateSection(index, value) {
        setDraft((current) => ({
            ...current,
            sections: current.sections.map((section, sectionIndex) => (
                sectionIndex === index
                    ? {
                        ...section,
                        paragraphs: value.split(/\n\s*\n/).filter(Boolean),
                    }
                    : section
            )),
        }));
    }

    async function downloadPdf() {
        setPdfError("");
        try {
            const [
                { default: pdfMake },
                { default: pdfFonts },
            ] = await Promise.all([
                import("pdfmake/build/pdfmake"),
                import("pdfmake/build/vfs_fonts"),
            ]);
            pdfMake.vfs = pdfFonts;
            const blob = await new Promise((resolve) => {
                pdfMake.createPdf(buildPdfDefinition(article)).getBlob(resolve);
            });
            const downloadUrl = URL.createObjectURL(blob);
            const downloadLink = document.createElement("a");
            downloadLink.href = downloadUrl;
            downloadLink.download = safeFilename(article.title);
            document.body.appendChild(downloadLink);
            downloadLink.click();
            downloadLink.remove();
            window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
        } catch (error) {
            setPdfError(
                error instanceof Error
                    ? `PDF download failed: ${error.message}`
                    : "PDF download failed. Please try again."
            );
        }
    }

    return (
        <section className="cited-article" aria-label="Generated cited article">
            <div className="cited-article-toolbar">
                <div>
                    <span className="article-generator-label">
                        CITED ARTICLE
                    </span>
                    <p>
                        {article.verification_summary.total_claims} claims
                        checked · {article.references.length} references
                    </p>
                </div>
                <div className="cited-article-actions">
                    {!editing && (
                        <button
                            type="button"
                            className="article-action-button"
                            onClick={startEditing}
                        >
                            Edit Article
                        </button>
                    )}
                    <button
                        type="button"
                        className="article-action-button article-action-primary"
                        onClick={downloadPdf}
                        disabled={editing}
                    >
                        Download PDF
                    </button>
                </div>
            </div>

            {article.edited_since_verification && (
                <p className="article-edit-notice" role="status">
                    Edited since verification. Saved changes have not been
                    reverified; citation markers are retained where they remain
                    in the text.
                </p>
            )}

            {pdfError && (
                <p className="article-editor-error" role="alert">{pdfError}</p>
            )}

            {editing ? (
                <div className="article-editor">
                    <label>
                        Headline
                        <input
                            value={draft.title}
                            onChange={(event) => setDraft({
                                ...draft,
                                title: event.target.value,
                            })}
                        />
                    </label>
                    <label>
                        Summary
                        <textarea
                            rows="3"
                            value={draft.summary}
                            onChange={(event) => setDraft({
                                ...draft,
                                summary: event.target.value,
                            })}
                        />
                    </label>
                    {draft.sections.map((section, index) => (
                        <label key={`${section.heading}-${index}`}>
                            {section.heading || "Article body"}
                            <textarea
                                rows={Math.max(
                                    5,
                                    section.paragraphs.join("\n\n").split("\n").length
                                )}
                                value={section.paragraphs.join("\n\n")}
                                onChange={(event) => updateSection(
                                    index,
                                    event.target.value
                                )}
                            />
                        </label>
                    ))}
                    <div className="article-editor-actions">
                        <button
                            type="button"
                            className="article-action-button"
                            onClick={cancelEditing}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="article-action-button article-action-primary"
                            onClick={saveChanges}
                            disabled={!draft.title.trim()}
                        >
                            Save Changes
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    <article className="cited-article-content">
                        <h1>
                            {renderCitations(article.title, article.references)}
                        </h1>
                        {article.summary && (
                            <p className="cited-article-summary">
                                {article.summary}
                            </p>
                        )}
                        {article.sections.map((section, sectionIndex) => (
                            <section
                                key={`${section.heading}-${sectionIndex}`}
                                className="cited-article-section"
                            >
                                {section.heading !== "Introduction" && (
                                    <h2>{section.heading}</h2>
                                )}
                                {section.paragraphs.map((paragraph, index) => (
                                    <p key={`${sectionIndex}-${index}`}>
                                        {renderCitations(
                                            paragraph,
                                            article.references
                                        )}
                                    </p>
                                ))}
                            </section>
                        ))}
                    </article>

                    {!!article.references.length && (
                        <section className="article-references">
                            <h2>References</h2>
                            <ol>
                                {article.references.map((reference) => (
                                    <li
                                        id={`reference-${reference.citation_id}`}
                                        key={reference.citation_id}
                                    >
                                        <strong>
                                            [{reference.citation_id}]{" "}
                                            {reference.source_title
                                                || "Source details unavailable"}
                                        </strong>
                                        <span>
                                            {[reference.publisher,
                                                reference.publication_date]
                                                .filter(Boolean)
                                                .join(" · ")}
                                        </span>
                                        {reference.url && (
                                            <a
                                                href={reference.url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                {reference.url}
                                            </a>
                                        )}
                                    </li>
                                ))}
                            </ol>
                        </section>
                    )}

                    {!!article.claim_verification.length && (
                        <section className="claim-verification-summary">
                            <h2>Claim verification</h2>
                            <p>
                                Citations use the evidence selected for each
                                claim; source passages may use different wording.
                            </p>
                            {article.claim_verification.map((claim) => (
                                <article
                                    className="claim-verification-item"
                                    key={claim.claim_id}
                                >
                                    <strong>
                                        {claim.verdict.replaceAll("_", " ")}
                                    </strong>
                                    <p>{claim.claim_text}</p>
                                    {claim.citation_ids.length > 0 && (
                                        <p>
                                            Evidence citations:{" "}
                                            {claim.citation_ids.map((citationId, index) => (
                                                <span key={citationId}>
                                                    {index > 0 && ", "}
                                                    <a
                                                        className="inline-citation"
                                                        href={`#reference-${citationId}`}
                                                    >
                                                        [{citationId}]
                                                    </a>
                                                </span>
                                            ))}
                                        </p>
                                    )}
                                    {!claim.mapped_to_article && (
                                        <small>
                                            This extracted claim could not be
                                            aligned to a specific passage in
                                            the article body.
                                        </small>
                                    )}
                                </article>
                            ))}
                        </section>
                    )}
                </>
            )}
        </section>
    );
}

export default CitedArticle;
