import hashlib
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from app.schemas.cited_article import (
    CitedArticleReference,
    CitedArticleResponse,
    CitedArticleSection,
    CitedClaimVerification,
)
from app.verification.schemas import ArticleVerificationResponse


_SENTENCE_BOUNDARY = re.compile(r"(?<=[.!?])\s+")


def assemble_cited_article(
    query: str,
    article: dict[str, Any],
    verification: ArticleVerificationResponse,
) -> CitedArticleResponse:
    references: list[CitedArticleReference] = []
    reference_ids: dict[tuple[str, ...], int] = {}
    claim_results = verification.verification_results
    section_inputs = [
        *[
            {
                "heading": str(section.get("heading") or ""),
                "content": section.get("content", ""),
            }
            for section in article.get("sections", [])
            if isinstance(section, dict)
        ],
    ]
    if article.get("key_points"):
        section_inputs.append(
            {
                "heading": "Key points",
                "content": "\n".join(
                    str(point)
                    for point in article["key_points"]
                    if point
                ).replace("\n", "\n\n"),
            }
        )
    if article.get("conclusion"):
        section_inputs.append(
            {
                "heading": "Conclusion",
                "content": article["conclusion"],
            }
        )

    claim_citation_ids: dict[str, list[int]] = {
        result.claim_id: [] for result in claim_results
    }

    def evidence_for_claim(claim_result: Any) -> list[Any]:
        if claim_result.verdict == "SUPPORTED":
            selected_ids = set(claim_result.supporting_evidence_ids)
            selected_indexes = _judge_indexes(
                claim_result,
                "supporting_evidence_indexes",
            )
        elif claim_result.verdict == "REFUTED":
            selected_ids = set(claim_result.contradicting_evidence_ids)
            selected_indexes = _judge_indexes(
                claim_result,
                "contradicting_evidence_indexes",
            )
        elif claim_result.verdict == "CONFLICTING_EVIDENCE":
            selected_ids = set(
                claim_result.supporting_evidence_ids
                + claim_result.contradicting_evidence_ids
            )
            selected_indexes = (
                _judge_indexes(claim_result, "supporting_evidence_indexes")
                + _judge_indexes(
                    claim_result,
                    "contradicting_evidence_indexes",
                )
            )
        else:
            return []

        return [
            reference
            for reference in claim_result.source_references
            if (
                reference.chunk_id in selected_ids
                or reference.faiss_id in selected_ids
                or reference.evidence_index in selected_indexes
            )
        ]

    claim_evidence = {
        result.claim_id: evidence_for_claim(result)
        for result in claim_results
    }
    original_title = str(article.get("title") or "TrustNews article")
    title = _annotate_paragraph(
        original_title,
        claim_results,
        claim_evidence,
        claim_citation_ids,
        references,
        reference_ids,
    )
    summary = _annotate_paragraph(
        str(article.get("introduction") or ""),
        claim_results,
        claim_evidence,
        claim_citation_ids,
        references,
        reference_ids,
    )

    assembled_sections = []
    for section in section_inputs:
        content = section["content"]
        if not isinstance(content, str) or not content.strip():
            continue
        paragraphs = [
            paragraph.strip()
            for paragraph in re.split(r"\n\s*\n", content.strip())
            if paragraph.strip()
        ]
        assembled_paragraphs = [
            _annotate_paragraph(
                paragraph,
                claim_results,
                claim_evidence,
                claim_citation_ids,
                references,
                reference_ids,
            )
            for paragraph in paragraphs
        ]
        assembled_sections.append(
            CitedArticleSection(
                heading=section["heading"],
                paragraphs=assembled_paragraphs,
            )
        )

    claim_verification = [
        CitedClaimVerification(
            claim_id=result.claim_id,
            claim_text=result.claim_text,
            article_quote=result.article_quote,
            verdict=result.verdict,
            confidence=result.confidence,
            evidence_ids=_claim_evidence_ids(result),
            citation_ids=claim_citation_ids[result.claim_id],
            mapped_to_article=bool(claim_citation_ids[result.claim_id])
            or _claim_text_occurs(
                result.article_quote or result.claim_text,
                section_inputs,
            )
            or _contains_claim(
                original_title,
                result.article_quote or result.claim_text,
            )
            or _contains_claim(
                str(article.get("introduction") or ""),
                result.article_quote or result.claim_text,
            ),
            steps=result.steps,
        )
        for result in claim_results
    ]

    return CitedArticleResponse(
        article_id=str(uuid.uuid4()),
        query=query,
        title=title,
        summary=summary,
        sections=assembled_sections,
        references=references,
        claim_verification=claim_verification,
        verification_summary=verification.summary,
        generated_at=datetime.now(timezone.utc),
    )


def article_to_verification_text(article: dict[str, Any]) -> str:
    parts = [
        str(article.get("title") or ""),
        str(article.get("introduction") or ""),
    ]
    for section in article.get("sections", []):
        if isinstance(section, dict):
            parts.extend([
                str(section.get("heading") or ""),
                str(section.get("content") or ""),
            ])
    parts.extend(
        str(point)
        for point in article.get("key_points", [])
        if point
    )
    parts.append(str(article.get("conclusion") or ""))
    return "\n\n".join(part for part in parts if part.strip())


def _annotate_paragraph(
    paragraph: str,
    claim_results: list[Any],
    claim_evidence: dict[str, list[Any]],
    claim_citation_ids: dict[str, list[int]],
    references: list[CitedArticleReference],
    reference_ids: dict[tuple[str, ...], int],
) -> str:
    sentences = _SENTENCE_BOUNDARY.split(paragraph)
    annotated_sentences = []
    for sentence in sentences:
        updated = sentence
        for claim in claim_results:
            claim_quote = claim.article_quote or claim.claim_text
            if not _contains_claim(sentence, claim_quote):
                continue
            citations = [
                _register_reference(reference, references, reference_ids)
                for reference in claim_evidence[claim.claim_id]
            ]
            claim_citation_ids[claim.claim_id] = list(
                dict.fromkeys(
                    claim_citation_ids[claim.claim_id] + citations
                )
            )
            markers = "".join(f"[{citation_id}]" for citation_id in citations)
            if claim.verdict == "SUPPORTED":
                if markers:
                    updated = _append_markers(updated, markers)
            elif claim.verdict == "REFUTED":
                updated = (
                    "Available evidence contradicts this claim: "
                    f"{claim.claim_text.rstrip(' .!?')}{markers}."
                )
            elif claim.verdict == "CONFLICTING_EVIDENCE":
                updated = (
                    "Available sources conflict on this claim: "
                    f"{claim.claim_text.rstrip(' .!?')}{markers}."
                )
            elif claim.verdict == "NOT_ENOUGH_EVIDENCE":
                updated = (
                    "This claim could not be verified from the available "
                    f"evidence: {claim.claim_text.rstrip(' .!?')}."
                )
        annotated_sentences.append(updated)
    return " ".join(annotated_sentences)


def _append_markers(text: str, markers: str) -> str:
    stripped = text.rstrip()
    if stripped and stripped[-1] in ".!?":
        return f"{stripped[:-1].rstrip()} {markers}{stripped[-1]}"
    return f"{stripped} {markers}"


def _contains_claim(text: str, claim: str) -> bool:
    normalized_text = _normalize(text)
    normalized_claim = _normalize(claim)
    if not normalized_text or not normalized_claim:
        return False
    return normalized_claim in normalized_text


def _claim_text_occurs(
    claim_text: str,
    sections: list[dict[str, Any]],
) -> bool:
    return any(
        _contains_claim(str(section.get("content") or ""), claim_text)
        for section in sections
    )


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().casefold().rstrip(" .!?")


def _judge_indexes(claim_result: Any, field: str) -> list[int]:
    for step in reversed(claim_result.steps):
        if step.stage == "judge" and step.status == "completed":
            indexes = step.output.get(field, [])
            return indexes if isinstance(indexes, list) else []
    return []


def _claim_evidence_ids(claim_result: Any) -> list[str]:
    return [
        str(value)
        for value in dict.fromkeys(
            claim_result.supporting_evidence_ids
            + claim_result.contradicting_evidence_ids
        )
    ]


def _register_reference(
    evidence: Any,
    references: list[CitedArticleReference],
    reference_ids: dict[tuple[str, ...], int],
) -> int:
    identity = _reference_identity(evidence)
    citation_id = reference_ids.get(identity)
    if citation_id is None:
        citation_id = len(references) + 1
        reference_ids[identity] = citation_id
        evidence_id = (
            evidence.chunk_id
            if evidence.chunk_id is not None
            else evidence.faiss_id
        )
        references.append(
            CitedArticleReference(
                citation_id=citation_id,
                source_title=evidence.title,
                publisher=evidence.source,
                publication_date=(
                    str(evidence.published_at)
                    if evidence.published_at is not None
                    else None
                ),
                url=evidence.url,
                evidence_ids=(
                    [str(evidence_id)] if evidence_id is not None else []
                ),
            )
        )
    else:
        evidence_id = (
            evidence.chunk_id
            if evidence.chunk_id is not None
            else evidence.faiss_id
        )
        reference = references[citation_id - 1]
        if (
            evidence_id is not None
            and str(evidence_id) not in reference.evidence_ids
        ):
            reference.evidence_ids.append(str(evidence_id))
    return citation_id


def _reference_identity(evidence: Any) -> tuple[str, ...]:
    if evidence.url:
        return ("url", evidence.url.strip().casefold())
    if evidence.chunk_id is not None:
        return ("chunk_id", str(evidence.chunk_id))
    if evidence.faiss_id is not None:
        return ("faiss_id", str(evidence.faiss_id))
    return (
        "metadata",
        evidence.title.strip().casefold(),
        evidence.source.strip().casefold(),
        str(evidence.published_at or ""),
        hashlib.sha256(evidence.content.encode("utf-8")).hexdigest(),
    )
