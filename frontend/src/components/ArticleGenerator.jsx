import { useState } from "react";
import CitedArticle from "./CitedArticle";
import {
    API_URL,
    generateArticle,
    generateCitedArticle,
    verifyArticle,
} from "../services/api";

function articleText(article) {
    return [
        article.title,
        article.introduction,
        ...article.sections.flatMap((section) => [
            section.heading,
            section.content,
        ]),
        ...article.key_points,
        article.conclusion,
    ].filter(Boolean).join("\n\n");
}

function articleParagraphs(content) {
    return content.split(/\n\s*\n/).map((paragraph) => paragraph.trim())
        .filter(Boolean);
}

function VerificationSteps({ steps }) {
    if (!steps?.length) {
        return null;
    }

    return (
        <details className="verification-step-list">
            <summary>Show inquiry, retrieval, evidence, and judge steps</summary>
            <ol>
                {steps.map((step) => (
                    <li key={`${step.sequence}-${step.stage}`}>
                        <strong>
                            Step {step.sequence}: {step.stage.replaceAll("_", " ")}
                            {" · "}{step.status}
                        </strong>
                        <p>{step.summary}</p>
                        {Object.keys(step.input || {}).length > 0 && (
                            <details>
                                <summary>Input</summary>
                                <pre>{JSON.stringify(step.input, null, 2)}</pre>
                            </details>
                        )}
                        {Object.keys(step.output || {}).length > 0 && (
                            <details>
                                <summary>Output</summary>
                                <pre>{JSON.stringify(step.output, null, 2)}</pre>
                            </details>
                        )}
                    </li>
                ))}
            </ol>
        </details>
    );
}

function VerificationResults({ verification }) {
    const { summary, verification_results: claims } = verification;

    return (
        <section className="article-workflow-panel" aria-live="polite">
            <h2>Extract and verify claims</h2>
            <p className="workflow-summary">
                {summary.total_claims} claims checked · {summary.supported} supported
                {" · "}{summary.refuted} refuted · {summary.conflicting_evidence}
                {" "}conflicting · {summary.not_enough_evidence} insufficient evidence
            </p>
            {claims.map((claim) => (
                <article className="workflow-claim" key={claim.claim_id}>
                    <strong>{claim.verdict.replaceAll("_", " ")}</strong>
                    <p>{claim.claim_text}</p>
                    <p>{claim.explanation}</p>
                    <p className="workflow-disclaimer">
                        AI assessment, not a guarantee of truth. Check the
                        evidence passages and original sources.
                    </p>
                    {!!claim.source_references.length && (
                        <ul className="workflow-evidence-list">
                            {claim.source_references.map((source, index) => (
                                <li key={`${claim.claim_id}-${source.evidence_index}-${index}`}>
                                    <strong>
                                        Evidence passage{" "}
                                        {Number.isInteger(source.evidence_index)
                                            ? source.evidence_index + 1
                                            : index + 1}
                                    </strong>
                                    {source.url ? (
                                        <a
                                            href={source.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                        >
                                            {source.title || source.source || source.url}
                                        </a>
                                    ) : (
                                        <span>{source.title || source.source || "Source details unavailable"}</span>
                                    )}
                                    {source.content && <p>{source.content}</p>}
                                </li>
                            ))}
                        </ul>
                    )}
                    <VerificationSteps steps={claim.steps} />
                </article>
            ))}
        </section>
    );
}

function GeneratedArticleView({ generated, onVerify, verifying, error }) {
    const article = generated.article;

    return (
        <article className="generated-article-view">
            <header>
                <span className="article-generator-label">GENERATED ARTICLE</span>
                <h1>{article.title}</h1>
                <a
                    className="classic-article-link"
                    href={`${API_URL}${generated.html_file}`}
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    Open the classic article page
                </a>
            </header>

            {article.introduction && (
                <p className="generated-article-introduction">
                    {article.introduction}
                </p>
            )}
            {article.sections.map((section, index) => (
                <section key={`${section.heading}-${index}`}>
                    <h2>{section.heading}</h2>
                    {articleParagraphs(section.content).map((paragraph, paragraphIndex) => (
                        <p key={`${index}-${paragraphIndex}`}>{paragraph}</p>
                    ))}
                </section>
            ))}
            {!!article.key_points.length && (
                <section>
                    <h2>Key points</h2>
                    <ul>
                        {article.key_points.map((point, index) => (
                            <li key={`${index}-${point}`}>{point}</li>
                        ))}
                    </ul>
                </section>
            )}
            {article.conclusion && (
                <section>
                    <h2>Conclusion</h2>
                    <p>{article.conclusion}</p>
                </section>
            )}

            <section className="article-workflow-panel">
                <h2>Claim verification</h2>
                <p>
                    Extract factual claims from this generated article and
                    compare them with the retrieved and additional evidence.
                </p>
                <button
                    type="button"
                    className="article-action-button article-action-primary"
                    onClick={onVerify}
                    disabled={verifying}
                >
                    {verifying ? "Extracting and verifying..." : "Extract and verify claims"}
                </button>
                {error && <p className="workflow-error" role="alert">{error}</p>}
            </section>
        </article>
    );
}

function ArticleGenerator({ query, results }) {
    const [generated, setGenerated] = useState(null);
    const [verification, setVerification] = useState(null);
    const [citedArticle, setCitedArticle] = useState(null);
    const [generating, setGenerating] = useState(false);
    const [verifying, setVerifying] = useState(false);
    const [assembling, setAssembling] = useState(false);
    const [generationError, setGenerationError] = useState("");
    const [verificationError, setVerificationError] = useState("");
    const [assemblyError, setAssemblyError] = useState("");

    async function handleGenerateArticle() {
        setGenerating(true);
        setGenerationError("");
        setVerificationError("");
        setAssemblyError("");
        setGenerated(null);
        setVerification(null);
        setCitedArticle(null);
        try {
            const data = await generateArticle(
                query,
                Math.max(1, Math.min(results.length, 10))
            );
            if (
                !data.article ||
                typeof data.article.title !== "string" ||
                !Array.isArray(data.article.sections) ||
                !Array.isArray(data.sources)
            ) {
                throw new Error("The backend returned an incomplete generated article.");
            }
            setGenerated(data);
        } catch (error) {
            setGenerationError(
                error instanceof Error ? error.message : "Unable to generate article."
            );
        } finally {
            setGenerating(false);
        }
    }

    async function handleVerify() {
        setVerifying(true);
        setVerificationError("");
        setAssemblyError("");
        setVerification(null);
        setCitedArticle(null);
        try {
            const data = await verifyArticle(
                articleText(generated.article),
                generated.sources
            );
            if (!Array.isArray(data.verification_results) || !data.summary) {
                throw new Error("The backend returned incomplete claim verification.");
            }
            setVerification(data);
        } catch (error) {
            setVerificationError(
                error instanceof Error ? error.message : "Unable to verify article claims."
            );
        } finally {
            setVerifying(false);
        }
    }

    async function handleGenerateCitedArticle() {
        setAssembling(true);
        setAssemblyError("");
        try {
            const data = await generateCitedArticle(
                query,
                generated.article,
                verification
            );
            if (
                typeof data.title !== "string" ||
                !Array.isArray(data.sections) ||
                !Array.isArray(data.references) ||
                !Array.isArray(data.claim_verification)
            ) {
                throw new Error("The backend returned an incomplete cited article.");
            }
            setCitedArticle(data);
        } catch (error) {
            setAssemblyError(
                error instanceof Error
                    ? error.message
                    : "Unable to assemble the cited article."
            );
        } finally {
            setAssembling(false);
        }
    }

    return (
        <section className="article-generator">
            <div className="article-generator-content">
                <div className="article-generator-icon">✦</div>
                <div className="article-generator-info">
                    <div className="article-generator-label">TRUSTNEWS AI</div>
                    <h2>Generate a complete article</h2>
                    <p>
                        Start with the generated article, verify its claims,
                        then create a cited version for editing and PDF export.
                    </p>
                    {query && (
                        <div className="article-query-preview">
                            <span>Based on</span>
                            <strong>"{query}"</strong>
                        </div>
                    )}
                </div>
                <button
                    className="generate-article-button"
                    onClick={handleGenerateArticle}
                    disabled={generating || verifying || assembling}
                >
                    {generating ? (
                        <>
                            <span className="button-spinner" />
                            Generating...
                        </>
                    ) : generated ? (
                        "Regenerate Article"
                    ) : (
                        <>
                            Generate Article
                            <span className="button-arrow">→</span>
                        </>
                    )}
                </button>
            </div>

            {generationError && (
                <p className="workflow-error" role="alert">{generationError}</p>
            )}

            {generated && (
                <GeneratedArticleView
                    generated={generated}
                    onVerify={handleVerify}
                    verifying={verifying}
                    error={verificationError}
                />
            )}

            {verification && (
                <>
                    <VerificationResults verification={verification} />
                    <section className="cited-article-next-step">
                        <div>
                            <h2>Next: generate the cited article</h2>
                            <p>
                                Use the verified claims and selected evidence
                                to add citations and qualify unsupported claims.
                            </p>
                        </div>
                        <button
                            type="button"
                            className="article-action-button article-action-primary"
                            onClick={handleGenerateCitedArticle}
                            disabled={assembling}
                        >
                            {assembling ? "Generating cited article..." : "Generate Cited Article"}
                        </button>
                        {assemblyError && (
                            <p className="workflow-error" role="alert">{assemblyError}</p>
                        )}
                    </section>
                </>
            )}

            {citedArticle && (
                <CitedArticle
                    article={citedArticle}
                    onArticleChange={setCitedArticle}
                />
            )}
        </section>
    );
}

export default ArticleGenerator;
