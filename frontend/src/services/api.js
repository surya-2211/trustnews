export const API_URL = "http://127.0.0.1:8000";

async function postJson(path, payload) {
    const response = await fetch(`${API_URL}${path}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
        throw new Error(
            data?.detail || `Request failed: ${response.status}`
        );
    }

    if (!data) {
        throw new Error("The backend returned an invalid response.");
    }
    return data;
}


export async function searchNews(query, topK = 5) {

    const response = await fetch(
        `${API_URL}/search`,
        {
            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({
                query: query,
                top_k: topK
            })
        }
    );


    if (!response.ok) {

        throw new Error(
            `Search failed: ${response.status}`
        );

    }


    return await response.json();
}

export async function generateArticle(query, topK = 5) {
    return postJson("/generate-article", {
        query,
        top_k: topK,
    });
}

export async function verifyArticle(articleText, sources, topK = 10) {
    return postJson("/verify-article", {
        article_text: articleText,
        sources,
        top_k: topK,
        max_retries: 2,
    });
}

export async function generateCitedArticle(query, article, verification) {
    return postJson("/assemble-cited-article", {
        query,
        article,
        verification,
    });
}
