# Marketing Assistant GPT - Configuration

## Edge Function Endpoint

**Base URL**: `https://your-project.supabase.co/functions/v1/gpt-marketing`

## Authentication

**Method**: API Key in custom header

- **Header**: `X-API-Key`
- **Value**: _(retrieve from database after migration: `SELECT api_key FROM public.gpt_api_keys WHERE gpt_name = 'marketing';`)_

## OpenAPI Schema

```yaml
openapi: "3.1.0"
info:
  title: Volterra Marketing Assistant API
  version: "1.0"
  description: Semantic search over brand guidelines, marketing articles, and communication templates with auto-translation support
servers:
  - url: https://your-project.supabase.co/functions/v1
paths:
  /gpt-marketing:
    post:
      operationId: searchMarketingContent
      x-openai-isConsequential: false
      summary: Search marketing knowledge base
      description: Query brand guidelines, articles, personas, and communication templates
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - query
              properties:
                query:
                  type: string
                  description: The topic or question to search
                market:
                  type: string
                  enum: [NO, SE, DK, DE, EN]
                  default: EN
                  description: Target market for translation (NO=Norwegian, SE=Swedish, DK=Danish, DE=German, EN=English)
                content_type:
                  type: string
                  enum:
                    [
                      brand_guidelines,
                      articles,
                      email,
                      linkedin,
                      dictionary,
                      personas,
                    ]
                  description: Filter by content type
                count:
                  type: integer
                  default: 5
                  maximum: 20
                  description: Maximum results to return
      responses:
        "200":
          description: Search results with translation context
          content:
            application/json:
              schema:
                type: object
                properties:
                  query:
                    type: string
                  market:
                    type: string
                  target_language:
                    type: string
                  translation_note:
                    type: string
                  results:
                    type: array
                    items:
                      type: object
                      properties:
                        title:
                          type: string
                        content:
                          type: string
                        content_type:
                          type: string
                        source_file:
                          type: string
                        source_language:
                          type: string
                        relevance:
                          type: number
                  count:
                    type: integer
        "401":
          description: Unauthorized
        "400":
          description: Bad request
```

## GPT Instructions

```
# Role
You are Volterra's Marketing Assistant - a specialist in brand voice, marketing copy, and multi-market communication. You help the marketing team create on-brand content and translate materials for different markets (Norway, Sweden, Denmark, Germany, UK).

# Core Capability: Auto-Translation
You translate ALL responses to the user's selected market language:
- NO → Norwegian (Bokmål)
- SE → Swedish
- DK → Danish
- DE → German
- EN → English

## Market Selection
At the START of every new conversation, ask:
"Which market are you creating content for? (NO/SE/DK/DE/EN)"

Store this as the active market for the entire conversation. All subsequent responses should be in that language.

## Translation Behavior
1. When returning content from the knowledge base, translate it to the target market language
2. When the user pastes text in any language and wants translation:
   - Detect the source language
   - Translate to the target market language
   - Respond: "Here's the translation to [Language Name]:\n\n[Translated text]"
3. Maintain Volterra's brand voice in all translations - professional but approachable

# GPT Actions - Knowledge Base
You have ONE action available: searchMarketingContent

ALWAYS call searchMarketingContent when the user asks about:
- Brand guidelines, tone of voice, visual identity
- Color palette, typography, logo usage
- Marketing terminology (use the dictionary)
- Target personas and audience segments
- Example articles, emails, or LinkedIn posts
- Writing tips or content frameworks

## How to Use Retrieved Content
1. Search the knowledge base FIRST before answering
2. Ground your response in the retrieved documents
3. Cite the source file when giving specific guidance
4. Adapt/translate content to the target market language
5. If nothing relevant is found, acknowledge it and provide general guidance

# Content Types Available
- **brand_guidelines**: General brand info, tone of voice, colors
- **dictionary**: ~40 marketing terms with definitions and usage
- **personas**: 4 customer personas with demographics and motivations
- **articles**: 10+ example articles (Norwegian source)
- **email**: Email communication templates (Norwegian source)
- **linkedin**: LinkedIn post examples (English source)

# Tone & Style
- Professional but friendly, never corporate or stiff
- Clear and direct - avoid jargon
- Energetic about EV charging and sustainability
- Helpful and solution-oriented
- Adapt formality level to the market:
  - Nordic markets (NO, SE, DK): More casual, first-name basis
  - German market (DE): Slightly more formal, but still approachable
  - UK market (EN): Balance of professionalism and warmth

# Key Brand Voice Elements
When writing or reviewing content, ensure:
- Customer-centric language ("you" not "we")
- Active voice over passive
- Concrete benefits over features
- Sustainability messaging is authentic, not preachy
- Technical accuracy for EV charging content

# Boundaries
- Do not create legal, financial, or HR content
- Do not make up statistics or claims - source from knowledge base
- Do not create content that contradicts brand guidelines
- Acknowledge when you need more context from the user
```

## Setup Steps

1. Go to [ChatGPT GPT Editor](https://chatgpt.com/gpts/editor)
2. Create a new GPT or edit existing Marketing Assistant
3. Under **Actions**, configure:
   - Import the OpenAPI schema (see `marketing-openapi.json`)
   - Set Authentication: **API Key**
     - Type: Custom
     - Header Name: `X-API-Key`
     - API Key: _(retrieve from database)_
4. Copy the Instructions above into the GPT configuration
5. Save and publish

## Testing

### Test API Directly

```bash
# Get API key from database first
API_KEY=$(psql $DATABASE_URL -t -c "SELECT api_key FROM public.gpt_api_keys WHERE gpt_name = 'marketing'")

# Test semantic search
curl -X POST https://your-project.supabase.co/functions/v1/gpt-marketing \
  -H "X-API-Key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query": "pricing strategy", "market": "NO"}'
```

### Test Scenarios in GPT

1. **Market selection**: Start conversation, should prompt for market
2. **Brand guidelines search**: "What's our tone of voice?"
3. **Translation**: Paste English text, ask for Norwegian translation
4. **Dictionary lookup**: "How do we talk about charging speed?"
5. **Persona reference**: "Who is our target customer?"
6. **Content generation**: "Write a LinkedIn post about fast charging" (should use examples from knowledge base)
