/**
 * A made-up Report v2 source over three small projects (decision B): a library, a park and a
 * school consultation in one fictional town, six conversations each. All names and text are
 * invented. fixture-cli.ts builds fixtures/multi.ts from it.
 */

import { buildSkeleton } from "../build";
import type { ReceiptKind } from "../contract";
import type { ExploreRecording } from "../fixture-cli";
import { sourcePopcornNodeId } from "../keys";
import type { SourceConversation, SourcePopcorn, SourceSnapshot } from "../types";

export const MULTI_REFERENCE_DATE = "2026-11-30T12:00:00.000Z";

const multiUuid5 = (kind: string) => Bun.randomUUIDv5(`dembrane:sample:multi:${kind}`, "url");

/** Theme keys the Popcorns below are written for; the recording designs one theme per key. */
type ThemeKey = "evening" | "routes" | "quiet" | "shared" | "upkeep" | null;

interface Row {
  readonly kind: ReceiptKind;
  readonly phrase: string;
  readonly quote: string;
  readonly theme: ThemeKey;
}

interface Conversation {
  readonly key: string;
  readonly day: string;
  readonly title: string;
  readonly summary: string;
  readonly popcorns: readonly Row[];
}

interface Project {
  readonly key: string;
  readonly name: string;
  readonly conversations: readonly Conversation[];
}

const r = (kind: ReceiptKind, theme: ThemeKey, phrase: string, quote: string): Row => ({
  kind,
  phrase,
  quote,
  theme,
});

const PROJECTS: readonly Project[] = [
  {
    key: "library",
    name: "Westbrook library hours",
    conversations: [
      {
        key: "lib-1",
        day: "2026-11-02",
        title: "Evening readers at the branch desk",
        summary: "Regular visitors on staying open later on weekdays.",
        popcorns: [
          r(
            "need",
            "evening",
            "Open until nine on two weekdays",
            "Two late evenings would change everything for me.",
          ),
          r(
            "observation",
            "evening",
            "The reading room empties at five sharp",
            "At five the lights go off and we all leave.",
          ),
          r(
            "idea",
            "shared",
            "Lend the meeting room to homework clubs",
            "The meeting room sits empty most afternoons.",
          ),
          r(
            "question",
            "upkeep",
            "Who pays for the extra staff hours",
            "Somebody has to pay the people on the desk.",
          ),
        ],
      },
      {
        key: "lib-2",
        day: "2026-11-03",
        title: "Students looking for quiet desks",
        summary: "Secondary pupils on where they can study after school.",
        popcorns: [
          r(
            "need",
            "quiet",
            "A silent floor for exam weeks",
            "During exams there is nowhere quiet at home.",
          ),
          r(
            "observation",
            "quiet",
            "Desks fill up within an hour of opening",
            "By four every desk is taken.",
          ),
          r(
            "practice",
            "quiet",
            "Students book desks through a paper list",
            "We write our names on the list at the door.",
          ),
          r(
            "objection",
            "evening",
            "Late hours without a guard feel unsafe",
            "I would not stay till nine without someone at the door.",
          ),
        ],
      },
      {
        key: "lib-3",
        day: "2026-11-05",
        title: "Parents of young readers",
        summary: "Parents on story hours and the walk to the library.",
        popcorns: [
          r(
            "need",
            "routes",
            "A safe crossing on the way to the library",
            "The road by the library has no crossing at all.",
          ),
          r(
            "idea",
            "shared",
            "Story hour in the park on summer Saturdays",
            "We could read outside when it is warm.",
          ),
          r(
            "observation",
            "routes",
            "Children walk in groups after school",
            "They come in little groups straight from school.",
          ),
          r(
            "decision",
            "evening",
            "Try one late evening before the summer",
            "Let us test Thursday first and see who comes.",
          ),
        ],
      },
      {
        key: "lib-4",
        day: "2026-11-09",
        title: "Volunteers at the book exchange",
        summary: "Volunteers on keeping the exchange shelves going.",
        popcorns: [
          r(
            "practice",
            "upkeep",
            "Volunteers sort donated books on Mondays",
            "Every Monday we sort what came in.",
          ),
          r(
            "need",
            "upkeep",
            "A small budget for shelving",
            "The shelves are bending under the weight.",
          ),
          r(
            "idea",
            "shared",
            "Swap shelves at the school entrance",
            "The school hall would be a good second spot.",
          ),
          r(
            "observation",
            null,
            "Most donations are cookbooks",
            "Half of what we get is cookbooks.",
          ),
        ],
      },
      {
        key: "lib-5",
        day: "2026-11-12",
        title: "Older residents and the reading room",
        summary: "Older visitors on daytime use and comfort.",
        popcorns: [
          r(
            "need",
            "quiet",
            "Comfortable chairs near the window",
            "My back cannot take the hard chairs.",
          ),
          r(
            "observation",
            "quiet",
            "Mornings are calm and mostly older visitors",
            "Before noon it is just us with the papers.",
          ),
          r(
            "objection",
            "evening",
            "Moving staff to evenings would cut mornings",
            "Do not take the morning hours away from us.",
          ),
          r(
            "todo",
            "upkeep",
            "Ask the council about the heating bill",
            "Someone should ask what the heating costs.",
          ),
        ],
      },
      {
        key: "lib-6",
        day: "2026-11-16",
        title: "Library staff meeting",
        summary: "Staff on rotas and what a late evening would need.",
        popcorns: [
          r(
            "distinction",
            "evening",
            "A late evening is staff time, not just lights",
            "Opening late means two people, not a switch.",
          ),
          r(
            "decision",
            "evening",
            "Pilot Thursday late opening in January",
            "We agreed to pilot Thursdays from January.",
          ),
          r(
            "need",
            "upkeep",
            "Cover for sick days on the late shift",
            "If one of us is ill the late night falls over.",
          ),
          r(
            "idea",
            "shared",
            "Share a caretaker with the school",
            "The school caretaker locks up nearby anyway.",
          ),
        ],
      },
    ],
  },
  {
    key: "park",
    name: "Millpond park renewal",
    conversations: [
      {
        key: "park-1",
        day: "2026-11-04",
        title: "Dog walkers at the main gate",
        summary: "Early and late walkers on paths and lighting.",
        popcorns: [
          r(
            "need",
            "evening",
            "Lights along the pond path",
            "After four in winter the path is pitch dark.",
          ),
          r(
            "observation",
            "routes",
            "The east path floods after rain",
            "The east path is a pond itself after rain.",
          ),
          r(
            "objection",
            "upkeep",
            "Bright lights would disturb the birds",
            "The herons nest right by that path.",
          ),
          r(
            "practice",
            null,
            "Walkers pick up litter on Sundays",
            "A few of us bring bags on Sunday.",
          ),
        ],
      },
      {
        key: "park-2",
        day: "2026-11-06",
        title: "Families at the playground",
        summary: "Parents on the playground and walking to school.",
        popcorns: [
          r(
            "need",
            "routes",
            "A lit path from the park to the school",
            "Half the class cuts through the park.",
          ),
          r(
            "observation",
            "routes",
            "Bikes and buggies share one narrow path",
            "There is no room to pass a buggy.",
          ),
          r(
            "idea",
            "shared",
            "Outdoor classroom by the old mill",
            "The school could teach science by the mill.",
          ),
          r(
            "question",
            "upkeep",
            "Who repairs the broken swing",
            "The swing has been broken since spring.",
          ),
        ],
      },
      {
        key: "park-3",
        day: "2026-11-10",
        title: "Neighbours of the bandstand",
        summary: "People living nearby on events and noise.",
        popcorns: [
          r(
            "objection",
            "evening",
            "Evening events run too late",
            "The music goes on past eleven.",
          ),
          r(
            "need",
            "quiet",
            "A quiet corner without amplified sound",
            "We need one corner where it stays quiet.",
          ),
          r(
            "idea",
            "shared",
            "Library reading tent at summer events",
            "The library could bring a tent of books.",
          ),
          r(
            "observation",
            null,
            "Bandstand bookings doubled this year",
            "There is something on every weekend now.",
          ),
        ],
      },
      {
        key: "park-4",
        day: "2026-11-13",
        title: "Park maintenance crew",
        summary: "The crew on mowing, drains and budgets.",
        popcorns: [
          r(
            "need",
            "upkeep",
            "Money to clear the drains each autumn",
            "The drains block with leaves every year.",
          ),
          r(
            "distinction",
            "upkeep",
            "Repairs come from one budget, new things from another",
            "We can buy a bench but not fix one.",
          ),
          r(
            "practice",
            "upkeep",
            "The crew logs every repair in a notebook",
            "It all goes in the green notebook.",
          ),
          r(
            "todo",
            "routes",
            "Raise the east path before next winter",
            "We should lift that path before the frost.",
          ),
        ],
      },
      {
        key: "park-5",
        day: "2026-11-18",
        title: "Teenagers at the skate ramp",
        summary: "Young people on where they can be after school.",
        popcorns: [
          r(
            "need",
            "evening",
            "Somewhere to meet after dark that is not the street",
            "After dark we have nowhere to go.",
          ),
          r(
            "observation",
            "quiet",
            "Some come to the park just to sit and read",
            "I come here to read, not to skate.",
          ),
          r(
            "idea",
            "shared",
            "Use the school gym on winter evenings",
            "The gym is empty every evening.",
          ),
          r(
            "objection",
            "routes",
            "The fence cuts off the short way home",
            "They fenced off the quick way home.",
          ),
        ],
      },
      {
        key: "park-6",
        day: "2026-11-21",
        title: "Friends of Millpond meeting",
        summary: "The friends group on priorities for the renewal.",
        popcorns: [
          r(
            "decision",
            "routes",
            "Put the school path first in the plan",
            "The path to the school comes first.",
          ),
          r(
            "decision",
            "evening",
            "Low lights on the pond path, shielded from the nests",
            "Low lights, pointed down, away from the herons.",
          ),
          r(
            "question",
            "upkeep",
            "Can volunteers adopt a flower bed",
            "Could we each look after one bed?",
          ),
          r(
            "observation",
            "shared",
            "The park shed could store school sports kit",
            "The shed is half empty.",
          ),
        ],
      },
    ],
  },
  {
    key: "school",
    name: "Hilltop school grounds",
    conversations: [
      {
        key: "sch-1",
        day: "2026-11-03",
        title: "Pupil council session",
        summary: "Pupils on the playground, the walk to school and study space.",
        popcorns: [
          r(
            "need",
            "quiet",
            "A quiet room to do homework after school",
            "There is nowhere to work when it is loud at home.",
          ),
          r(
            "observation",
            "routes",
            "Most of us walk through the park",
            "Everyone goes through the park in the morning.",
          ),
          r(
            "idea",
            "shared",
            "Open the playground to the street at weekends",
            "The playground is locked all weekend.",
          ),
          r(
            "need",
            "routes",
            "A crossing guard at the library road",
            "Cars go fast past the library.",
          ),
        ],
      },
      {
        key: "sch-2",
        day: "2026-11-07",
        title: "Teachers on the school grounds",
        summary: "Teachers on outdoor lessons and supervision.",
        popcorns: [
          r(
            "idea",
            "shared",
            "Science lessons at the millpond",
            "The pond is a lab on our doorstep.",
          ),
          r(
            "objection",
            "shared",
            "Sharing the gym means more cleaning",
            "Every extra booking is extra cleaning.",
          ),
          r(
            "distinction",
            "shared",
            "Shared use needs a key holder, not just a timetable",
            "Somebody has to hold the keys.",
          ),
          r(
            "observation",
            "quiet",
            "The library is where pupils go to revise",
            "In exam weeks they all go to the library.",
          ),
        ],
      },
      {
        key: "sch-3",
        day: "2026-11-11",
        title: "Parents at the school gate",
        summary: "Parents on traffic, lighting and after-school care.",
        popcorns: [
          r(
            "need",
            "routes",
            "A safe route that avoids the main road",
            "I will not let her walk along the main road.",
          ),
          r("need", "evening", "After-school care until six", "I finish work at half five."),
          r(
            "observation",
            "routes",
            "Parents park on the zigzag lines",
            "Every morning cars stop on the zigzags.",
          ),
          r(
            "idea",
            "routes",
            "A walking bus through the park",
            "We could walk them through the park together.",
          ),
        ],
      },
      {
        key: "sch-4",
        day: "2026-11-14",
        title: "Site manager walk-round",
        summary: "The site manager on the building, the roof and costs.",
        popcorns: [
          r(
            "need",
            "upkeep",
            "Fix the leaking roof over the hall",
            "The hall roof leaks every time it rains.",
          ),
          r(
            "practice",
            "upkeep",
            "Repairs wait for the summer holiday",
            "Anything big waits for August.",
          ),
          r(
            "question",
            "upkeep",
            "Who pays when neighbours use the hall",
            "If the street uses the hall, who covers the wear?",
          ),
          r(
            "decision",
            "shared",
            "Rent the hall on Saturdays from spring",
            "We will let the hall on Saturdays from April.",
          ),
        ],
      },
      {
        key: "sch-5",
        day: "2026-11-19",
        title: "Neighbourhood evening at the school",
        summary: "Residents on using the school outside school hours.",
        popcorns: [
          r(
            "need",
            "shared",
            "A room for neighbourhood meetings",
            "We have nowhere to meet as a street.",
          ),
          r(
            "observation",
            "evening",
            "The school is dark and empty by six",
            "After six the whole building is dark.",
          ),
          r(
            "idea",
            "evening",
            "Evening study hall run with the library",
            "The library and the school could run it together.",
          ),
          r(
            "objection",
            "evening",
            "Evening use brings parking trouble",
            "Evening events fill our street with cars.",
          ),
        ],
      },
      {
        key: "sch-6",
        day: "2026-11-24",
        title: "Governors on the grounds plan",
        summary: "Governors on priorities and money for the grounds.",
        popcorns: [
          r(
            "decision",
            "routes",
            "Ask the council for a crossing at the library road",
            "We will write to the council about the crossing.",
          ),
          r(
            "decision",
            "upkeep",
            "The roof comes before new play equipment",
            "The roof first, then the playground.",
          ),
          r(
            "todo",
            "shared",
            "Draft a shared-use agreement with the park and library",
            "Let us put shared use on paper.",
          ),
          r(
            "observation",
            null,
            "Enrolment is up for the third year",
            "We have more pupils every year.",
          ),
        ],
      },
    ],
  },
];

export const MULTI_PROJECT_IDS = PROJECTS.map((p) => multiUuid5(`project:${p.key}`));
const conversationDbId = (key: string) => multiUuid5(`conversation:${key}`);

/** The three projects as one source, owned by the library project, with ids per project. */
export function loadMultiSource(): SourceSnapshot {
  const conversations: SourceConversation[] = [];
  const popcorns: SourcePopcorn[] = [];
  PROJECTS.forEach((project, pi) => {
    const projectId = MULTI_PROJECT_IDS[pi] as string;
    project.conversations.forEach((conv, ci) => {
      const id = conversationDbId(conv.key);
      const iso = `${conv.day}T${String(10 + ci).padStart(2, "0")}:00:00.000Z`;
      conversations.push({
        projectId,
        conversationId: id,
        createdAt: iso,
        recordedAt: iso,
        title: conv.title,
        summary: conv.summary,
        provenance: "verified",
        tags: [],
        demographics: [],
      });
      conv.popcorns.forEach((row, ri) => {
        popcorns.push({
          projectId,
          popcornId: `p${ri + 1}`,
          conversationId: id,
          kind: row.kind,
          phrase: row.phrase,
          quote: row.quote,
          rev: 1,
          importanceRank: ri + 1,
          verified: true,
        });
      });
    });
  });
  return {
    projectId: MULTI_PROJECT_IDS[0] as string,
    verifyEnabled: true,
    projectName: PROJECTS[0]?.name ?? "",
    projectContext: "A made-up town: three consultations about a library, a park and a school.",
    language: "en",
    conversations,
    popcorns,
    capped: false,
    projects: PROJECTS.map((p, i) => ({ id: MULTI_PROJECT_IDS[i] as string, name: p.name })),
  };
}

const THEMES: readonly {
  key: Exclude<ThemeKey, null>;
  label: string;
  lead: string;
  synthesis: string;
}[] = [
  {
    key: "routes",
    label: "Safe routes to school",
    lead: "The walk between the school, the park and the library comes up in all three projects.",
    synthesis:
      "Pupils and parents describe one route: through Millpond park, past the library road, to the school gate. The park project wants the east path raised and lit; the school project asks for a crossing at the library road.\n\nThe friends of the park and the school governors each decided to put this route first.",
  },
  {
    key: "evening",
    label: "Open in the evening",
    lead: "Each project wants a building or a path usable after dark, and each names what it costs.",
    synthesis:
      "The library pilots a late Thursday, the park plans low lights on the pond path and the school is dark by six. Older readers and neighbours worry about what evenings take away: morning hours, quiet streets.\n\nAn evening study hall run by the library and the school joins two of these ideas.",
  },
  {
    key: "shared",
    label: "Sharing buildings",
    lead: "Rooms, halls and sheds sit empty in one project while another needs them.",
    synthesis:
      "The library meeting room, the school gym and hall, and the park shed are all offered for others to use. Teachers point out that sharing needs a key holder and extra cleaning.\n\nThe school governors want a shared-use agreement with the park and the library.",
  },
  {
    key: "upkeep",
    label: "Upkeep and who pays",
    lead: "Repairs wait in every project, and nobody is sure whose budget pays.",
    synthesis:
      "The school roof, the park drains and the library shelves all need money now. The park crew can buy new things but not repair old ones.\n\nShared use raises the same question in each project: who pays for the wear.",
  },
  {
    key: "quiet",
    label: "Quiet places to study",
    lead: "Pupils look for quiet in the library, the school and even the park.",
    synthesis:
      "Desks in the library fill within an hour, pupils ask for a homework room at school and some teenagers read in the park.\n\nOlder readers value the calm library mornings and do not want them traded for evenings.",
  },
];

/** The designed themes and their prose; no explored views, no planned chapters. */
export function buildMultiExploreRecording(): ExploreRecording {
  const source = loadMultiSource();
  const themeOf = new Map<string, ThemeKey>();
  PROJECTS.forEach((project, pi) => {
    for (const conv of project.conversations) {
      conv.popcorns.forEach((row, ri) => {
        const id = sourcePopcornNodeId(source, {
          projectId: MULTI_PROJECT_IDS[pi],
          conversationId: conversationDbId(conv.key),
          popcornId: `p${ri + 1}`,
        });
        themeOf.set(id, row.theme);
      });
    }
  });
  const groups = THEMES.map((t) => ({
    title: t.label,
    ids: [...themeOf.entries()].filter(([, k]) => k === t.key).map(([id]) => id),
  }));
  // Theme ids follow theme size, so the prose is keyed by the id each label received.
  const built = buildSkeleton(source, null, MULTI_REFERENCE_DATE, groups);
  const codeOf = new Map(built.popcorns.map((p) => [p.id, p.code]));
  const idOfLabel = new Map(built.themes.map((t) => [t.title, t.id]));
  return {
    usage: { calls: 12, tokens: 18400 },
    themes: groups.map((g) => ({
      label: g.title,
      codes: g.ids.map((id) => codeOf.get(id) ?? "").filter(Boolean),
    })),
    propose: {
      tensions: [],
      triangle: null,
      categorisations: [],
      pair_tensions: false,
      matrices: [],
      spotlights: [],
    },
    scores: [],
    plan: { chapters: [] },
    prose: {
      themes: Object.fromEntries(
        THEMES.map((t) => [
          idOfLabel.get(t.label) ?? t.key,
          { title: t.label, lead: t.lead, synthesis: t.synthesis },
        ]),
      ),
      chapters: {},
    },
  };
}
