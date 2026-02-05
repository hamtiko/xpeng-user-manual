import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";

const EMPTY_ARRAY = [];

function normalizeContent(html) {
  if (!html || typeof html !== "string") return "";
  return html
    .replace(/<!DOCTYPE[^>]*>/gi, "")
    .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, "")
    .replace(/<\/?html[^>]*>/gi, "")
    .replace(/<\/?body[^>]*>/gi, "");
}

function normalizeNumber(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function getOrder(page) {
  if (!page) return 0;
  if (typeof page.order === "number") return page.order;
  const parsed = Number.parseInt(page.order, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function buildIndex(pages) {
  const byId = new Map();
  const children = new Map();

  for (const page of pages) {
    if (!page || typeof page !== "object") continue;
    byId.set(page.id, page);
    const parentId = page.parentId ?? 0;
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(page.id);
  }

  for (const [parentId, ids] of children.entries()) {
    ids.sort((a, b) => {
      const pa = byId.get(a);
      const pb = byId.get(b);
      const orderDiff = getOrder(pa) - getOrder(pb);
      if (orderDiff !== 0) return orderDiff;
      const titleA = (pa?.title || "").toLowerCase();
      const titleB = (pb?.title || "").toLowerCase();
      if (titleA < titleB) return -1;
      if (titleA > titleB) return 1;
      return a - b;
    });
  }

  const roots = children.get(0) || [];
  return { byId, children, roots };
}

function getAncestorIds(id, byId) {
  const ancestors = [];
  let current = byId.get(id);
  let guard = 0;
  while (current && current.parentId && byId.has(current.parentId)) {
    ancestors.push(current.parentId);
    current = byId.get(current.parentId);
    guard += 1;
    if (guard > 2000) break;
  }
  return ancestors;
}

function findHiddenRootId(pages) {
  const target = normalizeNumber("UM2503021");
  for (const page of pages) {
    const normalized = normalizeNumber(page?.number || "");
    if (normalized.startsWith(target)) {
      return page.id;
    }
  }
  return null;
}

function resolvePageParam(param, byId) {
  if (!param) return null;
  const raw = String(param).trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const numeric = Number(raw);
    if (byId.has(numeric)) return numeric;
  }
  const normalized = normalizeNumber(raw);
  for (const [id, page] of byId.entries()) {
    if (!page) continue;
    if (normalizeNumber(page.number || "") === normalized) return id;
  }
  return null;
}

function extractPageNumberFromHref(href) {
  if (!href) return null;
  const raw = String(href);
  if (/^(https?:)?\/\//i.test(raw)) return null;
  if (/^(mailto:|tel:)/i.test(raw)) return null;
  const decoded = decodeURIComponent(raw);
  const match = decoded.match(/\/detail\/([^/]+)\//i);
  if (match?.[1]) return match[1];
  const hashMatch = decoded.match(/#\/detail\/([^/]+)\//i);
  if (hashMatch?.[1]) return hashMatch[1];
  return null;
}

function computeFilter({ roots, byId, children }, term) {
  const normalized = term.trim().toLowerCase();
  if (!normalized) {
    return { visibleIds: null, autoExpandIds: null, matchCount: 0 };
  }

  const visibleIds = new Set();
  const autoExpandIds = new Set();
  let matchCount = 0;

  const matches = (node) => {
    const title = node?.title || "";
    const number = node?.number || "";
    const version = node?.version || "";
    const haystack = `${title} ${number} ${version}`.toLowerCase();
    return haystack.includes(normalized);
  };

  const dfs = (id) => {
    const node = byId.get(id);
    if (!node) return false;
    const selfMatch = matches(node);
    if (selfMatch) matchCount += 1;

    let childMatch = false;
    const kids = children.get(id) || EMPTY_ARRAY;
    for (const childId of kids) {
      if (dfs(childId)) childMatch = true;
    }

    if (selfMatch || childMatch) {
      visibleIds.add(id);
      if (childMatch) autoExpandIds.add(id);
      return true;
    }
    return false;
  };

  for (const rootId of roots) {
    dfs(rootId);
  }

  return { visibleIds, autoExpandIds, matchCount };
}

function buildBreadcrumbs(id, byId) {
  const path = [];
  let current = byId.get(id);
  let guard = 0;
  while (current) {
    path.unshift(current);
    if (!current.parentId || !byId.has(current.parentId)) break;
    current = byId.get(current.parentId);
    guard += 1;
    if (guard > 2000) break;
  }
  return path;
}

function buildAccordionExpanded(id, byId, childrenByParent) {
  const next = new Set();
  if (!byId.has(id)) return next;
  for (const ancestorId of getAncestorIds(id, byId)) {
    next.add(ancestorId);
  }
  const kids = childrenByParent.get(id) || EMPTY_ARRAY;
  if (kids.length > 0) next.add(id);
  return next;
}

function TreeItem({
  id,
  level,
  byId,
  childrenByParent,
  expandedIds,
  onToggle,
  onSelect,
  selectedId,
  visibleIds
}) {
  const node = byId.get(id);
  if (!node) return null;
  if (visibleIds && !visibleIds.has(id)) return null;

  const childIds = childrenByParent.get(id) || EMPTY_ARRAY;
  const hasChildren = childIds.length > 0;
  const isExpanded = expandedIds.has(id);
  const isSelected = selectedId === id;
  const title = node.title || "Untitled";

  return (
    <div className="tree-node">
      <div
        className={`tree-row ${isSelected ? "selected" : ""}`}
        style={{ "--level": level }}
      >
        <button
          className="twisty"
          onClick={() => hasChildren && onToggle(id)}
          disabled={!hasChildren}
          aria-label={hasChildren ? "Toggle children" : "No children"}
          type="button"
        >
          <span className={`chevron ${isExpanded ? "open" : ""}`}>▸</span>
        </button>
        <button
          className="row-label"
          onClick={() => onSelect(id)}
          title={title}
          type="button"
        >
          <span className="row-title">{title}</span>
        </button>
      </div>
      {hasChildren && isExpanded ? (
        <div className="tree-children">
          {childIds.map((childId) => (
            <TreeItem
              key={childId}
              id={childId}
              level={level + 1}
              byId={byId}
              childrenByParent={childrenByParent}
              expandedIds={expandedIds}
              onToggle={onToggle}
              onSelect={onSelect}
              selectedId={selectedId}
              visibleIds={visibleIds}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [searchTerm, setSearchTerm] = useState("");
  const [visibleRoots, setVisibleRoots] = useState(EMPTY_ARRAY);
  const contentRef = useRef(null);

  useEffect(() => {
    let isMounted = true;
    fetch(`${import.meta.env.BASE_URL}data.json`)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Failed to load data.json (${response.status})`);
        }
        return response.json();
      })
      .then((payload) => {
        if (!isMounted) return;
        setData(payload);
      })
      .catch((err) => {
        if (!isMounted) return;
        setError(err.message || "Unable to load data.json");
      });
    return () => {
      isMounted = false;
    };
  }, []);

  const pageList = data?.pageList || EMPTY_ARRAY;

  const index = useMemo(() => {
    if (!data) return null;
    return buildIndex(pageList);
  }, [data, pageList]);

  useEffect(() => {
    if (!index) return;
    const hiddenRootId = findHiddenRootId(pageList);
    const roots = index.roots || EMPTY_ARRAY;
    if (hiddenRootId && roots.includes(hiddenRootId)) {
      const children = index.children.get(hiddenRootId) || EMPTY_ARRAY;
      const filteredRoots = roots.filter((id) => id !== hiddenRootId);
      setVisibleRoots([...children, ...filteredRoots]);
    } else {
      setVisibleRoots(roots);
    }
  }, [index, pageList]);

  useEffect(() => {
    if (!index || selectedId !== null || visibleRoots.length === 0) return;
    const url = new URL(window.location.href);
    const param = url.searchParams.get("page");
    const resolvedFromUrl = resolvePageParam(param, index.byId);
    const firstId = resolvedFromUrl ?? visibleRoots[0] ?? null;
    setSelectedId(firstId);
    if (firstId !== null && resolvedFromUrl) {
      setExpanded(buildAccordionExpanded(firstId, index.byId, index.children));
    } else {
      setExpanded(new Set());
    }
  }, [index, selectedId, visibleRoots]);

  const filter = useMemo(() => {
    if (!index) return { visibleIds: null, autoExpandIds: null, matchCount: 0 };
    return computeFilter(
      { ...index, roots: visibleRoots },
      searchTerm
    );
  }, [index, searchTerm, visibleRoots]);

  const expandedIds = expanded;

  const selectedPage = index?.byId.get(selectedId) || null;
  const breadcrumbs = selectedPage && index ? buildBreadcrumbs(selectedId, index.byId) : [];
  const cleanedContent = useMemo(
    () => normalizeContent(selectedPage?.content || ""),
    [selectedPage]
  );
  const contentLanguage = useMemo(() => {
    const content = `${selectedPage?.title || ""} ${selectedPage?.content || ""}`;
    const hasChinese = /[\u4e00-\u9fff]/.test(content);
    // Default to Chinese until we have real English content.
    return hasChinese ? "zh-Hans" : "zh-Hans";
  }, [selectedPage]);
  const childIds = useMemo(() => {
    if (!index || selectedId === null) return EMPTY_ARRAY;
    return index.children.get(selectedId) || EMPTY_ARRAY;
  }, [index, selectedId]);

  const scrollToTop = useCallback(() => {
    if (contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }
    if (typeof document !== "undefined") {
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  }, []);

  const handleContentClick = (event) => {
    if (!index) return;
    const anchor = event.target.closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    const number = extractPageNumberFromHref(href);
    if (!number) return;
    const targetId = resolvePageParam(number, index.byId);
    if (targetId === null) return;
    event.preventDefault();
    handleSelect(targetId);
  };

  const handleToggle = (id) => {
    if (!index) return;
    setExpanded((prev) => {
      const isExpanded = prev.has(id);
      if (!isExpanded) {
        return buildAccordionExpanded(id, index.byId, index.children);
      }
      const parentId = index.byId.get(id)?.parentId;
      if (parentId && index.byId.has(parentId)) {
        return buildAccordionExpanded(parentId, index.byId, index.children);
      }
      return new Set();
    });
  };

  const handleSelect = (id) => {
    setSelectedId(id);
    if (!index) return;
    setExpanded(buildAccordionExpanded(id, index.byId, index.children));
    scrollToTop();
  };

  useEffect(() => {
    if (!index || selectedId === null) return;
    const url = new URL(window.location.href);
    url.searchParams.set("page", String(selectedId));
    window.history.replaceState(null, "", url);
  }, [index, selectedId]);

  useLayoutEffect(() => {
    scrollToTop();
    const raf = requestAnimationFrame(scrollToTop);
    const timeout = setTimeout(scrollToTop, 80);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timeout);
    };
  }, [selectedId, cleanedContent, scrollToTop]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = contentLanguage;
    if (document.body) document.body.lang = contentLanguage;
    const meta = document.getElementById("page-language");
    if (meta) meta.setAttribute("content", contentLanguage);
  }, [contentLanguage]);

  const pageCount = pageList.length || 0;

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>Xpeng P7+ Manual</h1>
          <p className="subtitle">
            Browse the full P7+ user manual with fast navigation, search, and
            clean reading mode.
          </p>
        </div>
        <div className="header-card">
          <div className="header-stat">
            <span className="stat-label">Pages</span>
            <span className="stat-value">{pageCount}</span>
          </div>
          <div className="header-stat">
            <span className="stat-label">Search</span>
            <span className="stat-value">
              {searchTerm.trim() ? filter.matchCount : "-"}
            </span>
          </div>
        </div>
      </header>

      <div className="app-body">
        <aside className="sidebar">
          <div className="search">
            <input
              className="search-input"
              type="search"
              placeholder="Search titles, numbers, versions"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
            />
            <button
              className="clear-btn"
              type="button"
              onClick={() => setSearchTerm("")}
              disabled={!searchTerm}
            >
              Clear
            </button>
          </div>
          <div className="tree">
            {error ? (
              <div className="state error">{error}</div>
            ) : null}
            {!error && !index ? (
              <div className="state">Loading manual...</div>
            ) : null}
            {!error && index && index.roots.length === 0 ? (
              <div className="state">No pages found.</div>
            ) : null}
            {!error && index
              ? visibleRoots.map((rootId) => (
                  <TreeItem
                    key={rootId}
                    id={rootId}
                    level={0}
                    byId={index.byId}
                    childrenByParent={index.children}
                    expandedIds={expandedIds}
                    onToggle={handleToggle}
                    onSelect={handleSelect}
                    selectedId={selectedId}
                    visibleIds={filter.visibleIds}
                  />
                ))
              : null}
          </div>
        </aside>

        <main className="content-panel">
          {selectedPage ? (
            <>
              <div className="page-header">
                <div>
                  <h2>{selectedPage.title || "Untitled"}</h2>
                  <div className="breadcrumbs">
                    {breadcrumbs.map((crumb, index) => (
                      <span key={crumb.id} className="breadcrumb">
                        {crumb.title || "Untitled"}
                        {index < breadcrumbs.length - 1 ? (
                          <span className="breadcrumb-sep">/</span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="chips">
                  {selectedPage.version ? (
                    <span className="chip">{selectedPage.version}</span>
                  ) : null}
                </div>
              </div>
              {childIds.length > 0 ? (
                <div className="child-links">
                  <ul className="child-list">
                    {childIds.map((childId) => {
                      const child = index.byId.get(childId);
                      if (!child) return null;
                      return (
                        <li key={childId}>
                          <button
                            className="child-link"
                            type="button"
                            onClick={() => handleSelect(childId)}
                          >
                            <span className="child-name">{child.title || "Untitled"}</span>
                            {child.version ? (
                              <span className="child-version">{child.version}</span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
              <div className="page-content" ref={contentRef} key={selectedId ?? "empty"}>
                {cleanedContent ? (
                  <div
                    className="content-body"
                    onClick={handleContentClick}
                    lang={contentLanguage}
                    translate="yes"
                    dangerouslySetInnerHTML={{ __html: cleanedContent }}
                  />
                ) : childIds.length === 0 ? (
                  <div className="state">No content for this page.</div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="state">Select a page to begin.</div>
          )}
        </main>
      </div>
    </div>
  );
}
