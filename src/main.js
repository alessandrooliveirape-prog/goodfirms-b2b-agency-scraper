import { Actor, log } from 'apify';
import { CheerioCrawler } from 'crawlee';

const BASE_ORIGIN = 'https://www.goodfirms.co';

function cleanText(text) {
    if (!text) return null;
    const normalized = text.replace(/\s+/g, ' ').trim();
    return normalized.length > 0 ? normalized : null;
}

function toAbsoluteUrl(href) {
    if (!href) return null;
    try {
        return new URL(href, BASE_ORIGIN).toString();
    } catch {
        return null;
    }
}

function cleanWebsiteUrl(rawUrl) {
    if (!rawUrl) return null;
    try {
        const parsed = new URL(rawUrl, BASE_ORIGIN);
        // Strip GoodFirms tracking params so buyers get a clean B2B domain
        for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'ref']) {
            parsed.searchParams.delete(key);
        }
        return parsed.toString();
    } catch {
        return rawUrl;
    }
}

function parseRatingAndReviews(ratingRaw, reviewsRaw, cardText) {
    const combinedRegex = /\b([0-5]\.\d)(?:\s*[·•|/|-]?\s*)(\d{1,5})\s*reviews?\b/i;

    for (const source of [reviewsRaw, ratingRaw, cardText]) {
        if (!source) continue;
        const normalized = String(source).replace(/,/g, '');
        const match = normalized.match(combinedRegex);
        if (match) {
            const rating = Number.parseFloat(match[1]);
            const reviewsCount = Number.parseInt(match[2], 10);
            if (Number.isFinite(rating) && rating <= 5 && Number.isFinite(reviewsCount)) {
                return { rating, reviewsCount };
            }
        }
    }

    let rating = null;
    for (const source of [ratingRaw, reviewsRaw, cardText]) {
        if (!source) continue;
        const match = String(source).match(/\b([0-5]\.\d)\b/);
        if (match) {
            const value = Number.parseFloat(match[1]);
            if (Number.isFinite(value) && value <= 5) {
                rating = value;
                break;
            }
        }
    }

    let reviewsCount = null;
    for (const source of [reviewsRaw, ratingRaw, cardText]) {
        if (!source) continue;
        const normalized = String(source).replace(/,/g, '');
        const match = normalized.match(/\b(\d{1,5})\s*reviews?\b/i);
        if (match) {
            const value = Number.parseInt(match[1], 10);
            if (Number.isFinite(value)) {
                reviewsCount = value;
                break;
            }
        }
    }

    return { rating, reviewsCount };
}

function parseFoundedYear(text) {
    if (!text) return null;
    const match = text.match(/\b(19\d{2}|20[0-2]\d)\b/);
    return match ? Number.parseInt(match[1], 10) : null;
}

function parseHourlyRate(text) {
    if (!text) return null;
    const match = text.match(/(?:<\s*\$\d+|\$\d+\s*-\s*\$?\d+|\$\d+\+?)\s*\/\s*hr/i)
        || text.match(/(?:<\s*\$\d+|\$\d+\s*-\s*\$?\d+)/i);
    return match ? cleanText(match[0]) : null;
}

function parseTeamSize(text) {
    if (!text) return null;
    const match = text.match(/\b(?:<\s*10|2\s*-\s*9|10\s*-\s*49|50\s*-\s*249|250\s*-\s*999|1,000\s*-\s*9,999|10,000\+|Freelancer)\b/i);
    return match ? cleanText(match[0]) : null;
}

function extractJsonLdCompanies($) {
    const map = new Map();
    $('script[type="application/ld+json"]').each((_, el) => {
        try {
            const raw = $(el).contents().text();
            if (!raw) return;
            const parsed = JSON.parse(raw);
            const nodes = Array.isArray(parsed) ? parsed : [parsed];
            for (const node of nodes) {
                const items = node?.itemListElement || [];
                for (const entry of items) {
                    const item = entry?.item || entry;
                    const name = cleanText(item?.name);
                    if (!name) continue;
                    map.set(name.toLowerCase(), {
                        companyName: name,
                        profileUrl: toAbsoluteUrl(item?.url),
                        rating: item?.aggregateRating?.ratingValue
                            ? Number.parseFloat(item.aggregateRating.ratingValue)
                            : null,
                        reviewsCount: item?.aggregateRating?.reviewCount
                            ? Number.parseInt(item.aggregateRating.reviewCount, 10)
                            : null,
                    });
                }
            }
        } catch {
            // Ignore malformed JSON-LD blocks
        }
    });
    return map;
}

function extractCardsFromDom($, sourceUrl, jsonLdMap) {
    const results = [];
    const cardSelectors = [
        'li.firm-wrapper',
        '.firm-wrapper',
        '.firm-container',
        'article.firm-card',
        '[itemtype*="Organization"]',
    ];

    let $cards = $();
    for (const selector of cardSelectors) {
        const found = $(selector);
        if (found.length >= 3) {
            $cards = found;
            break;
        }
    }

    // Fallback heuristic if GoodFirms changes wrapper class names
    if ($cards.length === 0) {
        const seenParents = new Set();
        const fallbackNodes = [];
        $('a[href*="/company/"]').each((_, el) => {
            const parent = $(el).closest('li, article, section, div.card, div[class*="firm"]')[0];
            if (parent && !seenParents.has(parent)) {
                seenParents.add(parent);
                fallbackNodes.push(parent);
            }
        });
        $cards = $(fallbackNodes);
    }

    $cards.each((_, cardEl) => {
        const $card = $(cardEl);
        const cardText = cleanText($card.text()) || '';

        const $titleLink = $card.find('h3 a[href*="/company/"], h2 a[href*="/company/"], .firm-name a, a[href*="/company/"]').first();
        const companyName = cleanText($titleLink.text())
            || cleanText($card.find('h3, h2, .firm-name').first().text());

        if (!companyName || companyName.length < 2) return;

        const profileUrl = toAbsoluteUrl($titleLink.attr('href'));
        const ld = jsonLdMap.get(companyName.toLowerCase()) || {};

        // Website link (usually labeled Visit Website / Visit)
        let websiteUrl = null;
        $card.find('a[href]').each((__, a) => {
            const href = $(a).attr('href') || '';
            const label = (cleanText($(a).text()) || '').toLowerCase();
            if (
                href.startsWith('http')
                && !href.includes('goodfirms.co')
                && (label.includes('visit') || label.includes('website') || $(a).hasClass('visit-website'))
            ) {
                websiteUrl = cleanWebsiteUrl(href);
                return false;
            }
        });

        const ratingText = cleanText($card.find('.rating-number, .firm-rating, [class*="rating"]').first().text());
        const reviewsText = cleanText($card.find('.listinv_review_label, .reviews-count, a[href*="#reviews"], [class*="review"]').first().text());
        const rateText = cleanText($card.find('.firm-pricing, [class*="hourly"], [class*="rate"], [class*="pricing"]').first().text());
        const sizeText = cleanText($card.find('.firm-employees, [class*="employee"], [class*="team"]').first().text());
        const foundedText = cleanText($card.find('.firm-founded, [class*="founded"]').first().text());
        const locationText = cleanText($card.find('.firm-location, [class*="location"], .country-name').first().text());

        // Extract "Using AI Tools" badges if present
        const aiTools = [];
        $card.find('[class*="ai-tool"] li, [class*="ai_tool"] li, [class*="ai-tools"] span, .ai-tools-list li').each((__, toolEl) => {
            const tool = cleanText($(toolEl).text());
            if (tool && !/^\+\s*\d+\s*more$/i.test(tool) && !/^using ai tools$/i.test(tool)) {
                aiTools.push(tool);
            }
        });

        // Extract "Why <Company>?" highlight bullets if present
        const highlights = [];
        $card.find('[class*="why"] li, .firm-highlights li').each((__, li) => {
            const point = cleanText($(li).text());
            if (point) highlights.push(point);
        });

        const tagline = cleanText($card.find('.firm-short-description, .firm-description, p').first().text());
        const { rating, reviewsCount } = parseRatingAndReviews(ratingText, reviewsText, cardText);

        results.push({
            companyName,
            rating: rating ?? ld.rating ?? null,
            reviewsCount: reviewsCount ?? ld.reviewsCount ?? null,
            hourlyRate: parseHourlyRate(rateText) ?? parseHourlyRate(cardText),
            teamSize: parseTeamSize(sizeText) ?? parseTeamSize(cardText),
            foundedYear: parseFoundedYear(foundedText) ?? parseFoundedYear(cardText),
            location: locationText,
            aiTools: [...new Set(aiTools)],
            websiteUrl,
            profileUrl: profileUrl ?? ld.profileUrl ?? null,
            tagline,
            highlights: [...new Set(highlights)],
            sourceUrl,
            scrapedAt: new Date().toISOString(),
        });
    });

    return results;
}

function getNextPageUrl($, currentUrl, currentPage) {
    const nextHref = $('a[rel="next"], li.next a, .pagination a:contains("Next")').first().attr('href');
    if (nextHref) {
        return toAbsoluteUrl(nextHref);
    }
    const url = new URL(currentUrl);
    url.searchParams.set('page', String(currentPage + 1));
    return url.toString();
}

await Actor.init();

try {
    const input = (await Actor.getInput()) ?? {};
    const {
        startUrls = [
            { url: 'https://www.goodfirms.co/directory/languages/top-software-development-companies' },
        ],
        maxItems = 50,
        maxPages = 5,
        minRating = 0,
        locationFilter = '',
        includeAiToolsOnly = false,
        proxyConfiguration: proxyConfigInput,
    } = input;

    const normalizedLocationFilter = locationFilter.trim().toLowerCase();
    const proxyConfiguration = proxyConfigInput
        ? await Actor.createProxyConfiguration(proxyConfigInput)
        : undefined;

    const seenKeys = new Set();
    const metrics = {
        pagesFetched: 0,
        itemsSaved: 0,
        itemsFilteredOut: 0,
        duplicatesSkipped: 0,
        emptyPages: 0,
        blockedPages: 0,
    };

    const initialRequests = startUrls
        .map((entry) => (typeof entry === 'string' ? entry : entry?.url))
        .filter(Boolean)
        .map((url) => ({
            url,
            userData: { pageNumber: 1, rootUrl: url },
        }));

    if (initialRequests.length === 0) {
        throw new Error('At least one valid GoodFirms directory URL is required in startUrls.');
    }

    const crawler = new CheerioCrawler({
        proxyConfiguration,
        maxConcurrency: 3,
        maxRequestRetries: 3,
        requestHandlerTimeoutSecs: 45,
        additionalMimeTypes: ['text/html'],
        preNavigationHooks: [
            ({ request }) => {
                request.headers = {
                    ...request.headers,
                    'Accept-Language': 'en-US,en;q=0.9',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                };
            },
        ],
        async requestHandler({ request, $, body, enqueueLinks, crawler: activeCrawler }) {
            if (metrics.itemsSaved >= maxItems) {
                await activeCrawler.autoscaledPool?.abort();
                return;
            }

            metrics.pagesFetched += 1;
            const pageNumber = request.userData?.pageNumber ?? 1;
            const rawHtml = typeof body === 'string' ? body : body?.toString('utf8') || '';

            // Body-level silent-failure / anti-bot check
            const lowerHtml = rawHtml.toLowerCase();
            if (
                rawHtml.length < 2500
                || lowerHtml.includes('attention required! | cloudflare')
                || lowerHtml.includes('verify you are human')
            ) {
                metrics.blockedPages += 1;
                throw new Error(`Blocked or challenge page detected on ${request.url}`);
            }

            const jsonLdMap = extractJsonLdCompanies($);
            const extracted = extractCardsFromDom($, request.url, jsonLdMap);

            if (extracted.length === 0) {
                metrics.emptyPages += 1;
                log.warning('No agency cards extracted on page — stopping pagination for this branch.', {
                    url: request.url,
                    pageNumber,
                });
                return;
            }

            const batchToPush = [];
            for (const item of extracted) {
                if (metrics.itemsSaved + batchToPush.length >= maxItems) break;

                const dedupeKey = (item.profileUrl || item.companyName).toLowerCase();
                if (seenKeys.has(dedupeKey)) {
                    metrics.duplicatesSkipped += 1;
                    continue;
                }
                seenKeys.add(dedupeKey);

                if (minRating > 0 && (item.rating === null || item.rating < minRating)) {
                    metrics.itemsFilteredOut += 1;
                    continue;
                }
                if (
                    normalizedLocationFilter
                    && !(item.location || '').toLowerCase().includes(normalizedLocationFilter)
                ) {
                    metrics.itemsFilteredOut += 1;
                    continue;
                }
                if (includeAiToolsOnly && (!item.aiTools || item.aiTools.length === 0)) {
                    metrics.itemsFilteredOut += 1;
                    continue;
                }

                batchToPush.push(item);
            }

            if (batchToPush.length > 0) {
                // In Apify Pay-Per-Event with `apify-default-dataset-item`,
                // each pushed item is billed automatically as soon as saved.
                await Actor.pushData(batchToPush);
                metrics.itemsSaved += batchToPush.length;
                log.info(`Saved ${batchToPush.length} agencies (total: ${metrics.itemsSaved}/${maxItems})`, {
                    url: request.url,
                    pageNumber,
                });
            }

            if (metrics.itemsSaved < maxItems && pageNumber < maxPages) {
                const nextUrl = getNextPageUrl($, request.url, pageNumber);
                if (nextUrl && nextUrl !== request.url) {
                    await activeCrawler.addRequests([
                        {
                            url: nextUrl,
                            userData: {
                                pageNumber: pageNumber + 1,
                                rootUrl: request.userData?.rootUrl || request.url,
                            },
                        },
                    ]);
                }
            }
        },
        failedRequestHandler({ request, error }) {
            log.error(`Failed to process ${request.url}: ${error.message}`);
        },
    });

    await crawler.run(initialRequests);

    log.info('Run completed.', metrics);
    await Actor.setValue('RUN_METRICS', metrics);
} finally {
    await Actor.exit();
}
