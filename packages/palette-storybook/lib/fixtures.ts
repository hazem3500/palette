// Feedback the stories show, in the API's own shapes (see packages/komo/src/types.ts).
// Times are relative to the moment a story mounts, so ages always read the same ("2h").
import type { Comment, Identity, Thread } from "../../komo/src/types.ts";
import type { Language } from "./host-page.ts";

export const ENDPOINT = "https://palette.storybook.test/api/";
export const PROJECT = "storybook";

export const people = {
  alex: { id: "alex", name: "Alex Morgan", verified: true, accentColor: "#c8b5f4" },
  sam: { id: "sam", name: "Sam Lee", verified: true, accentColor: "#85b5ff" },
  taylor: { id: "taylor", name: "Taylor Reed", verified: true, accentColor: "#84d9bb" },
  layla: { id: "layla", name: "ليلى حسن", verified: true, accentColor: "#f5af87" },
  omar: { id: "omar", name: "عمر خالد", verified: true, accentColor: "#efa5c6" },
  guest: { id: "guest:jo", name: "Jo Park", verified: false },
} satisfies Record<string, Identity>;

/** The signed-in reviewer in every story that has one. */
export const me = people.alex;

const minute = 60_000;
const hour = 60 * minute;

let seq = 0;
export function resetIds() {
  seq = 0;
}

export function comment(body: string, author: Identity, ago: number, extra: Partial<Comment> = {}): Comment {
  return { id: `c${++seq}`, body, author, createdAt: Date.now() - ago, editedAt: null, reactions: {}, ...extra };
}

/**
 * Where pins sit on the demo site: an element id and a point inside it as fractions of
 * its box. A pin hangs above and to the right of its point, so the points sit on the
 * top edge or in empty corners: no pin lands on a headline, a button label or a number
 * (the smoke check measures it). Arabic pages mirror x, because their text starts on the right.
 */
export const anchors = {
  hero: ["#hero-title", 0.9, -0.3],
  cta: ["#cta", 1, 0],
  revenue: ["#kpi-revenue", 0.85, 0.25],
  customers: ["#kpi-customers", 0.85, 0.25],
  churn: ["#kpi-churn", 0.85, 0.25],
  chart: ["#chart", 0.9, 0.12],
  plan: ["#plan", 0.8, 0.2],
  row: ["#row-3", 0.99, 0.5],
} as const;
export type AnchorName = keyof typeof anchors;

export function thread(id: string, where: AnchorName, comments: Comment[], extra: Partial<Thread> = {}, rtl = false): Thread {
  const [selector, at, y] = anchors[where];
  const x = rtl ? 1 - at : at;
  return {
    id,
    page: "/",
    anchor: { selector, text: "", x, y, width: 0, height: 0, pageX: 0, pageY: 0, viewportWidth: 1280 },
    resolved: false,
    resolvedBy: null,
    createdAt: comments[0]!.createdAt,
    updatedAt: comments.at(-1)!.createdAt,
    tags: [],
    comments,
    ...extra,
  };
}

/** A comment image the fake API serves (see fake-api.ts). */
export const imageUrl = (threadId: string, commentId: string) =>
  `${ENDPOINT}threads/${threadId}/comments/${commentId}/image?project=${PROJECT}`;

export const LONG_TEXT =
  "The legend overlaps the last bar at 1280px and again on a 390px phone, where it also pushes the axis labels under the fold. " +
  "I tried it in Safari, Chrome and Firefox and it is the same everywhere, so it is not a browser quirk. " +
  "Could we move the legend above the chart, keep it on one line, and let it scroll sideways when the months don't fit? " +
  "While we're there: the bars use the brand blue at full strength, which fights with the primary button right above. " +
  "A lighter tint for past months and the full colour for the current one would read better and point the eye at what changed. " +
  "https://github.com/hazem3500/palette/issues/1 has the screenshots from last week's review, and the design file has the new legend.";

export const LONG_WORD = "Supercalifragilisticexpialidocious-enterprise-customer-retention-and-subscription-metrics-dashboard";

/** The everyday set: a handful of open threads across the page, in either language. */
export function pageThreads(language: Language = "en"): Thread[] {
  resetIds();
  if (language === "ar") {
    const mirrored = (id: string, where: AnchorName, comments: Comment[], extra: Partial<Thread> = {}) => thread(id, where, comments, extra, true);
    return [
      mirrored("t-hero", "hero", [
        comment("العنوان طويل قليلًا على الهاتف. هل يمكننا حذف «لكل فريق»؟", people.layla, 2 * hour),
        comment("موافق، لنجرّب النسخة الأقصر.", people.omar, hour, { reactions: { "👍": ["layla", "alex"] } }),
      ]),
      mirrored("t-cta", "cta", [comment("يجب أن يستخدم هذا الزر اللون الأساسي، فهو يبدو ثانويًا الآن.", people.omar, 90 * minute)]),
      mirrored("t-chart", "chart", [
        comment("وسيلة الإيضاح تغطي العمود الأخير عند عرض ١٢٨٠ بكسل.", people.layla, 15 * minute),
        comment("أراها أيضًا. هل ننقلها فوق الرسم البياني؟", people.omar, 10 * minute),
        comment("نعم من فضلك.", people.alex, 5 * minute),
      ]),
      mirrored("t-row", "row", [comment("لون شارة الحالة لا يطابق نظام التصميم.", people.layla, 4 * minute)]),
    ];
  }
  return [
    thread("t-hero", "hero", [
      comment("Headline feels a bit long on phones. Could we drop “for every team”?", people.sam, 2 * hour),
      comment("Agreed, let's try the shorter one.", people.alex, hour, { reactions: { "👍": ["sam", "taylor"] } }),
    ], { tags: ["copy"] }),
    thread("t-cta", "cta", [comment("This button should use the primary colour, it reads as secondary right now.", people.taylor, 90 * minute)], { tags: ["design"] }),
    thread("t-revenue", "revenue", [comment("Can we show the period these numbers cover?", people.sam, 30 * minute)]),
    thread("t-chart", "chart", [
      comment("The chart legend overlaps the last bar at 1280px.", people.taylor, 15 * minute),
      comment("I see it too. Moving the legend above the chart?", people.sam, 10 * minute, { reactions: { "👀": ["alex"] } }),
      comment("Yes please.", people.alex, 5 * minute),
    ]),
    thread("t-row", "row", [comment("Status pill colour doesn't match the design system.", people.sam, 4 * minute)], { tags: ["design"] }),
  ];
}

/** One rich conversation: replies, reactions, an edited comment and an attached image. */
export function richThread(): Thread {
  resetIds();
  const first = comment("The chart legend overlaps the last bar at 1280px. Screenshot attached.", people.taylor, 3 * hour);
  first.image = imageUrl("t-chart", first.id);
  return thread("t-chart", "chart", [
    first,
    comment("I see it too. Moving the legend above the chart?", people.sam, 2 * hour, {
      reactions: { "👍": ["taylor", "alex"], "🎉": ["taylor"] },
      editedAt: Date.now() - 100 * minute,
    }),
    comment("Yes please. @Sam can you take this one?", people.alex, 30 * minute, { reactions: { "👀": ["sam"] } }),
    comment("On it. I'll post a preview link here when it's up.", people.sam, 5 * minute),
  ], { tags: ["design", "chart"] });
}

const bodies = [
  "Spacing between the cards feels uneven at this width.",
  "Can this number link to the full report?",
  "The empty state here could use a short explanation.",
  "Typo: “recieve” should be “receive”.",
  "Hover colour is too close to the resting one.",
  "Does this follow the dark theme?",
  "Let's align this with the header grid.",
  "This label wraps onto two lines on smaller laptops.",
  "Could we round these values to whole dollars?",
  "The icon and the text aren't vertically centred.",
];
const crowd: AnchorName[] = ["hero", "cta", "revenue", "customers", "churn", "chart", "plan", "row"];
const authors = [people.sam, people.taylor, people.alex, people.guest];

/** `count` threads spread over the page, newest first, a few resolved, for the busy drawer. */
export function manyThreads(count: number): Thread[] {
  resetIds();
  return Array.from({ length: count }, (_, i) => {
    const comments = [comment(bodies[i % bodies.length]!, authors[i % authors.length]!, (count - i) * 7 * minute)];
    if (i % 3 === 0) comments.push(comment("Good catch, fixing it.", people.alex, (count - i) * 7 * minute - minute));
    return thread(`t-${i + 1}`, crowd[i % crowd.length]!, comments, {
      resolved: i % 5 === 4,
      resolvedBy: i % 5 === 4 ? people.alex : null,
      tags: i % 4 === 0 ? ["design"] : i % 4 === 1 ? ["copy"] : [],
    });
  });
}

/** One thread whose text and author name are as long as the API allows them to be in practice. */
export function longThread(): Thread {
  resetIds();
  return thread("t-long", "chart", [
    comment(LONG_TEXT, { id: "long", name: "Aleksandra Wiśniewska-Kowalczyk-Montgomery", verified: true }, 40 * minute),
    comment(LONG_WORD, people.sam, 20 * minute),
  ], { tags: ["a-long-tag-that-still-needs-to-wrap-without-overflow", "design"] });
}
