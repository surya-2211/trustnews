from pydantic import BaseModel, Field


class GenerateCitedArticleRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    top_k: int = Field(default=10, ge=1, le=30)
