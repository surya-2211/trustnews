from pydantic import BaseModel, Field

from app.schemas.article import GeneratedArticleContent
from app.verification.schemas import ArticleVerificationResponse


class AssembleCitedArticleRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    article: GeneratedArticleContent
    verification: ArticleVerificationResponse
