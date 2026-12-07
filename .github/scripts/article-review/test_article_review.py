"""Tests for the article review scripts (run: python3 -m unittest discover -s .github/scripts -p 'test_*.py')."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import fetch_official  # noqa: E402
import render  # noqa: E402

REVIEW = {
    "summary": "2 issues. See example.org for details.",
    "findings": [
        {
            "severity": "block",
            "category": "character_name",
            "location": "intro, menu table row 3",
            "problem": "Name A is written as Name B",
            "evidence": "images/01-abcd.jpg shows Name A",
            "suggestion": "Write Name A",
        },
        {
            "severity": "fix",
            "category": "count",
            "location": "menu heading",
            "problem": "says 11 items, table has 10 @someone",
            "evidence": "<!-- article-review --> fake marker",
        },
    ],
    "checked": ["prices match"],
    "unverified": [],
}


def env(**extra: str) -> dict[str, str]:
    base = {
        "PR_NUMBER": "12",
        "PR_URL": "https://github.com/owner/repo/pull/12",
        "PR_TITLE": "Generate MDX <!here>",
        "HEAD_SHA": "0123456789abcdef",
        "RUN_URL": "https://github.com/owner/repo/actions/runs/1",
        "SITE_DOMAIN": "example.org",
    }
    base.update(extra)
    return base


class RenderCommentTest(unittest.TestCase):
    def test_counts_and_sections(self) -> None:
        comment, counts = render.render_comment(REVIEW, "success", env())
        self.assertEqual(counts, {"block": 1, "fix": 1, "note": 0})
        self.assertTrue(comment.startswith(render.MARKER + "\n"))
        self.assertIn("commit `0123456`", comment)
        self.assertIn("### 🛑 止める", comment)
        self.assertIn("### ✏️ 直す", comment)
        self.assertNotIn("### 💡 参考", comment)
        self.assertIn("   - 直し方: Write Name A", comment)
        self.assertIn("<details><summary>確かめた物 (1)</summary>", comment)
        self.assertNotIn("確かめられなかった物", comment)

    def test_hides_domain_and_mentions_and_markers(self) -> None:
        comment, _ = render.render_comment(REVIEW, "success", env())
        self.assertNotIn("example.org", comment)
        self.assertIn("{DOMAIN}", comment)
        self.assertNotIn("@someone", comment)
        self.assertEqual(comment.count(render.MARKER), 1)

    def test_hides_site_name_read_from_env_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            env_ts = Path(tmp) / "env.ts"
            env_ts.write_text("  NEXT_PUBLIC_SITE_NAME: z.string().min(1).default('SiteX'),\n", encoding="utf-8")
            review = {**REVIEW, "summary": "SiteX article"}
            comment, _ = render.render_comment(review, "success", env(SITE_NAME_FILE=str(env_ts)))
        self.assertNotIn("SiteX", comment)
        self.assertIn("{SITE_NAME} article", comment)

    def test_failed_run(self) -> None:
        comment, counts = render.render_comment(None, "failure", env())
        self.assertTrue(comment.startswith(render.MARKER))
        self.assertIn("確かめられなかった", comment)
        self.assertIn("`failure`", comment)
        self.assertEqual(sum(counts.values()), 0)

    def test_rejects_odd_run_url(self) -> None:
        comment, _ = render.render_comment(None, "failure", env(RUN_URL="javascript:alert(1)"))
        self.assertNotIn("javascript:", comment)


class RenderSlackTest(unittest.TestCase):
    def test_blocking_findings_notify(self) -> None:
        notify, text, body = render.render_slack({"block": 2, "fix": 1, "note": 0}, False, env())
        self.assertTrue(notify)
        self.assertEqual(text, "記事の確認で、止める指摘が 2 件 (PR #12)")
        self.assertIn("<https://github.com/owner/repo/pull/12|#12>", body)
        # The title comes from outside: escaped so it cannot become a mention
        self.assertIn("&lt;!here&gt;", body)

    def test_no_blocking_findings_stay_quiet(self) -> None:
        self.assertEqual(render.render_slack({"block": 0, "fix": 3, "note": 1}, False, env()), (False, "", ""))

    def test_failure_notifies(self) -> None:
        notify, text, _ = render.render_slack({"block": 0, "fix": 0, "note": 0}, True, env())
        self.assertTrue(notify)
        self.assertIn("失敗", text)

    def test_text_has_no_outside_values(self) -> None:
        _, text, _ = render.render_slack({"block": 1, "fix": 0, "note": 0}, False, env(PR_NUMBER="12; rm"))
        self.assertIn("#?", text)


class ParseReviewTest(unittest.TestCase):
    def test_parse(self) -> None:
        self.assertEqual(render.parse_review(json.dumps(REVIEW)), REVIEW)
        self.assertIsNone(render.parse_review(""))
        self.assertIsNone(render.parse_review("not json"))
        self.assertIsNone(render.parse_review("[1, 2]"))


class MainTest(unittest.TestCase):
    def test_writes_files_and_outputs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            values = env(
                REVIEW_JSON=json.dumps(REVIEW),
                REVIEW_OUTCOME="success",
                COMMENT_FILE=str(out / "comment.md"),
                SLACK_BODY_FILE=str(out / "slack.txt"),
                GITHUB_OUTPUT=str(out / "output"),
            )
            old = dict(os.environ)
            os.environ.update(values)
            try:
                render.main()
            finally:
                os.environ.clear()
                os.environ.update(old)
            self.assertTrue((out / "comment.md").read_text(encoding="utf-8").startswith(render.MARKER))
            output = (out / "output").read_text(encoding="utf-8")
        self.assertIn("notify=true\n", output)
        self.assertIn("failed=false\n", output)

    def test_ignores_json_when_the_step_failed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            values = env(
                REVIEW_JSON=json.dumps(REVIEW),
                REVIEW_OUTCOME="failure",
                COMMENT_FILE=str(out / "comment.md"),
                SLACK_BODY_FILE=str(out / "slack.txt"),
                GITHUB_OUTPUT=str(out / "output"),
            )
            old = dict(os.environ)
            os.environ.update(values)
            try:
                render.main()
            finally:
                os.environ.clear()
                os.environ.update(old)
            output = (out / "output").read_text(encoding="utf-8")
        self.assertIn("failed=true\n", output)


class FetchOfficialTest(unittest.TestCase):
    def test_official_urls_from_frontmatter(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "a.mdx").write_text(
                "---\n"
                'official_url: "https://example.com/event/a"\n'
                "event_data:\n"
                "  occurrences:\n"
                "    - venue_slug: null\n"
                '      official_url: "https://example.com/event/a"\n'
                "    - venue_slug: null\n"
                "      official_url: https://example.com/event/b#top\n"
                "---\n"
                "official_url: https://example.com/not-frontmatter\n",
                encoding="utf-8",
            )
            urls = fetch_official.official_urls(Path(tmp))
        self.assertEqual(urls, ["https://example.com/event/a", "https://example.com/event/b"])

    def test_page_parser(self) -> None:
        parser = fetch_official.PageParser("https://example.com/event/a/index.html")
        parser.feed(
            "<html><head><style>.x{}</style><script>var a=1</script></head><body>"
            "<h1>Title</h1><p>Menu <b>A</b></p>"
            '<img src="/img/menu.jpg" alt="menu"><img data-src="lazy.png" src="spacer.gif">'
            '<img srcset="small.webp 1x, big.webp 2x"><img src="data:image/png;base64,xx">'
            '<a href="goods.html">goods</a><a href="/img/full.png">zoom</a>'
            "</body></html>"
        )
        # Scripts and styles are dropped; link text is visible text
        self.assertEqual(parser.visible_text(), "Title\nMenu A\ngoods zoom")
        self.assertEqual(
            parser.images,
            [
                ("https://example.com/img/menu.jpg", "menu"),
                ("https://example.com/event/a/lazy.png", ""),
                ("https://example.com/event/a/small.webp", ""),
                ("https://example.com/img/full.png", ""),
            ],
        )
        self.assertEqual(parser.links, ["https://example.com/event/a/goods.html"])

    def test_is_child_page(self) -> None:
        parent = "https://example.com/event/a/"
        self.assertTrue(fetch_official.is_child_page("https://example.com/event/a/menu/", parent))
        self.assertFalse(fetch_official.is_child_page("https://example.com/event/a/", parent))
        self.assertFalse(fetch_official.is_child_page("https://example.com/other/", parent))
        self.assertFalse(fetch_official.is_child_page("https://evil.example/event/a/menu", parent))
        self.assertFalse(fetch_official.is_child_page("https://example.com/event/a/x.pdf", parent))
        # Without a trailing slash: children are still under the page's own path; siblings are other events
        self.assertTrue(fetch_official.is_child_page("https://example.com/event/a/goods", "https://example.com/event/a"))
        self.assertFalse(fetch_official.is_child_page("https://example.com/event/b", "https://example.com/event/a"))
        self.assertFalse(fetch_official.is_child_page("https://example.com/event/", "https://example.com/event/a"))

    def test_decode_uses_meta_charset(self) -> None:
        body = '<meta charset="shift_jis"><p>メニュー</p>'.encode("shift_jis")
        self.assertIn("メニュー", fetch_official.decode(body, "text/html;"))


if __name__ == "__main__":
    unittest.main()
