"""Tests for the article review scripts (run: python3 -B -m unittest discover -s .github/scripts/article-review -p 'test_*.py')."""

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


SCRUB = render.scrubber("example.org", "SiteX")


class RenderCommentTest(unittest.TestCase):
    def test_counts_and_sections(self) -> None:
        comment, counts = render.render_comment(REVIEW, "success", env(), SCRUB)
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
        comment, _ = render.render_comment(REVIEW, "success", env(), SCRUB)
        self.assertNotIn("example.org", comment)
        self.assertIn("{DOMAIN}", comment)
        self.assertNotIn("@someone", comment)
        self.assertEqual(comment.count(render.MARKER), 1)

    def test_hides_site_name(self) -> None:
        review = {**REVIEW, "summary": "SiteX article"}
        comment, _ = render.render_comment(review, "success", env(), SCRUB)
        self.assertNotIn("SiteX", comment)
        self.assertIn("{SITE_NAME} article", comment)

    def test_failed_run(self) -> None:
        comment, counts = render.render_comment(None, "failure", env(), SCRUB)
        self.assertTrue(comment.startswith(render.MARKER))
        self.assertIn("確かめられなかった", comment)
        self.assertIn("`failure`", comment)
        self.assertEqual(sum(counts.values()), 0)

    def test_rejects_odd_run_url(self) -> None:
        comment, _ = render.render_comment(None, "failure", env(RUN_URL="javascript:alert(1)"), SCRUB)
        self.assertNotIn("javascript:", comment)


class ScrubTest(unittest.TestCase):
    def test_reads_the_site_name_from_env_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            env_ts = Path(tmp) / "env.ts"
            env_ts.write_text("  NEXT_PUBLIC_SITE_NAME: z.string().min(1).default('SiteX'),\n", encoding="utf-8")
            self.assertEqual(render.site_name(str(env_ts)), "SiteX")
        self.assertEqual(render.site_name(""), "")

    def test_hides_the_domain_name_part_in_any_spelling(self) -> None:
        scrub = render.scrubber("my-site.org", "")
        self.assertEqual(scrub("images.my-site.org/a.jpg"), "images.{DOMAIN}/a.jpg")
        self.assertEqual(scrub("My Site and MY_SITE and mysite"), "{SITE_NAME} and {SITE_NAME} and {SITE_NAME}")


class RedactTest(unittest.TestCase):
    def test_redacts_tokens(self) -> None:
        scrub = render.scrubber("", "")
        self.assertEqual(scrub("token ghs_" + "A" * 36 + " end"), "token [REDACTED] end")
        self.assertEqual(scrub("key sk-ant-oat01-" + "x" * 30), "key [REDACTED]")
        self.assertEqual(scrub("images/01-5311a663.jpg"), "images/01-5311a663.jpg")


class CopiesCriteriaTest(unittest.TestCase):
    def test_detects_a_copied_cell_or_sentence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            criteria = Path(tmp) / "criteria.md"
            criteria.write_text("| `item_name` | 公式に無い品目があるかどうかを、画像と照らして見る | 止める |\n", encoding="utf-8")
            copied = {**REVIEW, "checked": ["公式に無い品目があるかどうかを、画像と照らして見る"]}
            self.assertTrue(render.copies_criteria(copied, str(criteria)))
            # Line breaks and spaces inserted into the copy do not hide it
            split = {**REVIEW, "summary": "公式に無い品目があるか\nどうかを、 画像と照らして見る"}
            self.assertTrue(render.copies_criteria(split, str(criteria)))
            # Naming a category is allowed
            self.assertFalse(render.copies_criteria({**REVIEW, "summary": "`item_name` 1 件"}, str(criteria)))

    def test_detects_a_copied_line(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            criteria = Path(tmp) / "criteria.md"
            criteria.write_text("# Title\n- a rule that is long enough to count as a copy\n- short\n", encoding="utf-8")
            copied = {**REVIEW, "summary": "x a rule that is long enough to count as a copy y"}
            self.assertTrue(render.copies_criteria(copied, str(criteria)))
            self.assertFalse(render.copies_criteria(REVIEW, str(criteria)))
            self.assertFalse(render.copies_criteria({**REVIEW, "summary": "short"}, str(criteria)))
        self.assertFalse(render.copies_criteria(REVIEW, ""))


class RenderSlackTest(unittest.TestCase):
    def test_blocking_findings_notify(self) -> None:
        text, body = render.render_slack({"block": 2, "fix": 1, "note": 0}, False, env(), SCRUB)
        self.assertEqual(text, "記事の確認で、止める指摘が 2 件 (PR #12)")
        self.assertIn("<https://github.com/owner/repo/pull/12|#12>", body)
        # The title comes from outside: escaped so it cannot become a mention
        self.assertIn("&lt;!here&gt;", body)

    def test_no_blocking_findings_stay_quiet(self) -> None:
        self.assertEqual(render.render_slack({"block": 0, "fix": 3, "note": 1}, False, env(), SCRUB), ("", ""))

    def test_failure_notifies(self) -> None:
        text, _ = render.render_slack({"block": 0, "fix": 0, "note": 0}, True, env(), SCRUB)
        self.assertIn("失敗", text)

    def test_cuts_the_title_before_escaping(self) -> None:
        _, body = render.render_slack({"block": 1, "fix": 0, "note": 0}, False, env(PR_TITLE="あ" * 199 + "&b"), SCRUB)
        self.assertIn("あ&amp;\n", body)

    def test_text_has_no_outside_values(self) -> None:
        text, _ = render.render_slack({"block": 1, "fix": 0, "note": 0}, False, env(PR_NUMBER="12; rm"), SCRUB)
        self.assertIn("#?", text)


class ParseReviewTest(unittest.TestCase):
    def test_parse(self) -> None:
        self.assertEqual(render.parse_review(json.dumps(REVIEW)), REVIEW)
        self.assertIsNone(render.parse_review(""))
        self.assertIsNone(render.parse_review("not json"))
        self.assertIsNone(render.parse_review("[1, 2]"))


def run_main(values: dict[str, str]) -> int:
    old = dict(os.environ)
    os.environ.update(values)
    try:
        return render.main()
    finally:
        os.environ.clear()
        os.environ.update(old)


class MainTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name)
        env_ts = self.out / "env.ts"
        env_ts.write_text("NEXT_PUBLIC_SITE_NAME: z.string().default('SiteX'),\n", encoding="utf-8")
        self.site_name_file = str(env_ts)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_refuses_to_post_without_names_to_hide(self) -> None:
        out = self.out
        values = env(
            SITE_DOMAIN="",
            SITE_NAME_FILE=self.site_name_file,
            REVIEW_JSON=json.dumps(REVIEW),
            REVIEW_OUTCOME="success",
            COMMENT_FILE=str(out / "comment.md"),
            SLACK_BODY_FILE=str(out / "slack.txt"),
            GITHUB_OUTPUT=str(out / "output"),
        )
        self.assertEqual(run_main(values), 1)
        self.assertFalse((out / "comment.md").exists())
        self.assertEqual(run_main({**values, "SITE_DOMAIN": "example.org", "SITE_NAME_FILE": str(out / "none.ts")}), 1)

    def test_does_not_post_a_copy_of_the_criteria(self) -> None:
        out = self.out
        criteria = out / "criteria.md"
        criteria.write_text("- Name A is written as Name B\n", encoding="utf-8")
        values = env(
            SITE_NAME_FILE=self.site_name_file,
            CRITERIA_FILE=str(criteria),
            REVIEW_JSON=json.dumps(REVIEW),
            REVIEW_OUTCOME="success",
            COMMENT_FILE=str(out / "comment.md"),
            SLACK_BODY_FILE=str(out / "slack.txt"),
            GITHUB_OUTPUT=str(out / "output"),
        )
        self.assertEqual(run_main(values), 0)
        comment = (out / "comment.md").read_text(encoding="utf-8")
        self.assertNotIn("Name A is written as Name B", comment)
        self.assertIn("copied-criteria", comment)
        self.assertIn("failed=true\n", (out / "output").read_text(encoding="utf-8"))

    def test_writes_files_and_outputs(self) -> None:
        out = self.out
        values = env(
            SITE_NAME_FILE=self.site_name_file,
            REVIEW_JSON=json.dumps(REVIEW),
            REVIEW_OUTCOME="success",
            COMMENT_FILE=str(out / "comment.md"),
            SLACK_BODY_FILE=str(out / "slack.txt"),
            GITHUB_OUTPUT=str(out / "output"),
        )
        self.assertEqual(run_main(values), 0)
        self.assertTrue((out / "comment.md").read_text(encoding="utf-8").startswith(render.MARKER))
        output = (out / "output").read_text(encoding="utf-8")
        self.assertIn("notify=true\n", output)
        self.assertIn("failed=false\n", output)

    def test_ignores_json_when_the_step_failed(self) -> None:
        out = self.out
        values = env(
            SITE_NAME_FILE=self.site_name_file,
            REVIEW_JSON=json.dumps(REVIEW),
            REVIEW_OUTCOME="failure",
            COMMENT_FILE=str(out / "comment.md"),
            SLACK_BODY_FILE=str(out / "slack.txt"),
            GITHUB_OUTPUT=str(out / "output"),
        )
        self.assertEqual(run_main(values), 0)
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
            urls = fetch_official.all_official_urls(Path(tmp))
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

    def test_decode_falls_back_on_unknown_charset(self) -> None:
        self.assertEqual(fetch_official.decode(b'<meta charset="x-sjis">ok', "text/html;"), '<meta charset="x-sjis">ok')

    def test_decode_uses_meta_charset(self) -> None:
        body = '<meta charset="shift_jis"><p>メニュー</p>'.encode("shift_jis")
        self.assertIn("メニュー", fetch_official.decode(body, "text/html;"))


if __name__ == "__main__":
    unittest.main()
