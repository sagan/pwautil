export interface MermaidSample {
  id: string;
  labelKey: string;
  beautifulSupported: boolean;
  code: string;
}

export const DEFAULT_MERMAID_CONFIG = `{
  "theme": "default"
}`;

export const MERMAID_SAMPLES: MermaidSample[] = [
  {
    id: "flowchart",
    labelKey: "mermaid.sample.flowchart",
    beautifulSupported: true,
    code: `flowchart TD
    A[Christmas] -->|Get money| B(Go shopping)
    B --> C{Let me think}
    C -->|One| D[Laptop]
    C -->|Two| E[iPhone]
    C -->|Three| F[fa:fa-car Car]`,
  },
  {
    id: "sequence",
    labelKey: "mermaid.sample.sequence",
    beautifulSupported: true,
    code: `sequenceDiagram
    Alice->>+John: Hello John, how are you?
    Alice->>+John: John, can you hear me?
    John-->>-Alice: Hi Alice, I can hear you!
    John-->>-Alice: I feel great!`,
  },
  {
    id: "class",
    labelKey: "mermaid.sample.class",
    beautifulSupported: true,
    code: `classDiagram
    Animal <|-- Duck
    Animal <|-- Fish
    Animal <|-- Zebra
    Animal : +int age
    Animal : +String gender
    Animal: +isMammal()
    Animal: +mate()
    class Duck{
      +String beakColor
      +swim()
      +quack()
    }
    class Fish{
      -int sizeInFeet
      -canEat()
    }
    class Zebra{
      +bool is_wild
      +run()
    }`,
  },
  {
    id: "state",
    labelKey: "mermaid.sample.state",
    beautifulSupported: true,
    code: `stateDiagram-v2
    [*] --> Still
    Still --> [*]
    Still --> Moving
    Moving --> Still
    Moving --> Crash
    Crash --> [*]`,
  },
  {
    id: "er",
    labelKey: "mermaid.sample.er",
    beautifulSupported: true,
    code: `erDiagram
    CUSTOMER }|..|{ DELIVERY-ADDRESS : has
    CUSTOMER ||--o{ ORDER : places
    CUSTOMER ||--o{ INVOICE : "liable for"
    DELIVERY-ADDRESS ||--o{ ORDER : receives
    INVOICE ||--|{ ORDER : covers
    ORDER ||--|{ ORDER-ITEM : includes
    PRODUCT-CATEGORY ||--|{ PRODUCT : contains
    PRODUCT ||--o{ ORDER-ITEM : "ordered in"`,
  },
  {
    id: "xychart",
    labelKey: "mermaid.sample.xychart",
    beautifulSupported: true,
    code: `xychart-beta
    title "Sales Revenue"
    x-axis [jan, feb, mar, apr, may, jun, jul, aug, sep, oct, nov, dec]
    y-axis "Revenue (in $)" 4000 --> 11000
    bar [5000, 6000, 7500, 8200, 9500, 10500, 11000, 10200, 9200, 8500, 7000, 6000]
    line [5000, 6000, 7500, 8200, 9500, 10500, 11000, 10200, 9200, 8500, 7000, 6000]`,
  },
  {
    id: "gantt",
    labelKey: "mermaid.sample.gantt",
    beautifulSupported: false,
    code: `gantt
    title A Gantt Diagram
    dateFormat  YYYY-MM-DD
    section Section
    A task           :a1, 2026-01-01, 30d
    Another task     :after a1  , 20d
    section Another
    Task in sec      :2026-01-12  , 12d
    another task      : 24d`,
  },
  {
    id: "pie",
    labelKey: "mermaid.sample.pie",
    beautifulSupported: false,
    code: `pie title Pets adopted by volunteers
    "Dogs" : 386
    "Cats" : 85
    "Rats" : 15`,
  },
  {
    id: "git",
    labelKey: "mermaid.sample.git",
    beautifulSupported: false,
    code: `gitGraph
    commit
    commit
    branch develop
    checkout develop
    commit
    commit
    checkout main
    merge develop
    commit
    commit`,
  },
  {
    id: "mindmap",
    labelKey: "mermaid.sample.mindmap",
    beautifulSupported: false,
    code: `mindmap
  root((mindmap))
    Origins
      Long history
      ::icon(fa fa-book)
      Popularisation
        British popular psychology author Tony Buzan
    Research
      On effectiveness<br/>and features
      On Automatic creation
        Uses
            Creative techniques
            Strategic planning
            Argument mapping
    Tools
      Pen and paper
      Mermaid`,
  },
  {
    id: "timeline",
    labelKey: "mermaid.sample.timeline",
    beautifulSupported: false,
    code: `timeline
    title History of Social Media Platform
    2002 : LinkedIn
    2004 : Facebook
         : Google
    2005 : Youtube
    2006 : Twitter`,
  },
  {
    id: "quadrant",
    labelKey: "mermaid.sample.quadrant",
    beautifulSupported: false,
    code: `quadrantChart
    title Reach and engagement of campaigns
    x-axis Low Reach --> High Reach
    y-axis Low Engagement --> High Engagement
    quadrant-1 We should expand
    quadrant-2 Need to promote
    quadrant-3 Re-evaluate
    quadrant-4 May be improved
    Campaign A: [0.3, 0.6]
    Campaign B: [0.45, 0.23]
    Campaign C: [0.57, 0.69]
    Campaign D: [0.78, 0.34]
    Campaign E: [0.40, 0.34]
    Campaign F: [0.35, 0.78]`,
  },
];

export const DEFAULT_DIAGRAM_CODE = MERMAID_SAMPLES[0].code;

const DIAGRAM_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /^(flowchart|graph)\b/i, label: "Flowchart" },
  { re: /^sequenceDiagram\b/i, label: "Sequence" },
  { re: /^classDiagram\b/i, label: "Class" },
  { re: /^stateDiagram(-v2)?\b/i, label: "State" },
  { re: /^erDiagram\b/i, label: "ER" },
  { re: /^gantt\b/i, label: "Gantt" },
  { re: /^pie\b/i, label: "Pie" },
  { re: /^gitGraph\b/i, label: "GitGraph" },
  { re: /^mindmap\b/i, label: "Mindmap" },
  { re: /^timeline\b/i, label: "Timeline" },
  { re: /^xychart(-beta)?\b/i, label: "XYChart" },
  { re: /^quadrantChart\b/i, label: "Quadrant" },
  { re: /^journey\b/i, label: "Journey" },
  { re: /^requirementDiagram\b/i, label: "Requirement" },
  { re: /^sankey(-beta)?\b/i, label: "Sankey" },
  { re: /^block(-beta)?\b/i, label: "Block" },
  { re: /^packet(-beta)?\b/i, label: "Packet" },
  { re: /^architecture(-beta)?\b/i, label: "Architecture" },
  { re: /^kanban\b/i, label: "Kanban" },
  { re: /^C4(Context|Container|Component|Dynamic|Deployment)\b/i, label: "C4" },
];

export function detectDiagramType(code: string): string {
  const lines = code.split(/\r?\n/);
  let inFrontmatter = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (i === 0 && trimmed === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === "---") inFrontmatter = false;
      continue;
    }
    if (trimmed.startsWith("%%")) continue;
    for (const p of DIAGRAM_PATTERNS) {
      if (p.re.test(trimmed)) return p.label;
    }
    break;
  }
  return "";
}

/**
 * Extract the first ```mermaid fenced block if a Markdown file is opened,
 * otherwise return the raw text.
 */
export function extractMermaidSource(text: string): string {
  const match = text.match(/```mermaid\s*\r?\n([\s\S]*?)```/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  return text;
}
