/**
 * Adding skills to a resume without AI: the posting's keywords the person
 * says they have, each put in the group of skills it belongs with.
 */
import { mentions } from '../jobs/keywords';
import type { ResumeDoc, ResumeSkillGroup } from '../types';

type Family = 'language' | 'framework' | 'data' | 'tool' | 'method';

const FAMILIES: Record<Exclude<Family, 'method'>, string> = {
  language:
    'Python|Java|JavaScript|TypeScript|C|C++|C#|Go|Rust|Ruby|PHP|Swift|Kotlin|Scala|R|MATLAB|SQL|Bash|Perl|Haskell|Elixir|Dart|Objective-C|Lua|Julia|Solidity|Verilog|VHDL|Assembly|CUDA|HTML|CSS',
  framework:
    'React|React Native|Angular|Vue|Svelte|Next.js|Node.js|Express|Django|Flask|FastAPI|Spring|Ruby on Rails|.NET|GraphQL|REST APIs|gRPC|Redux|Tailwind|jQuery|Pandas|NumPy|scikit-learn|TensorFlow|PyTorch|Keras|Hugging Face|Flutter|SwiftUI|Jest|Cypress|Selenium|Playwright|JUnit|pytest|ROS',
  data: 'PostgreSQL|MySQL|MongoDB|Redis|SQLite|Oracle|SQL Server|Cassandra|DynamoDB|Elasticsearch|BigQuery|Redshift|Snowflake|Databricks',
  tool:
    'Kafka|RabbitMQ|Spark|Hadoop|Airflow|dbt|Tableau|Power BI|Looker|Excel|AWS|Azure|GCP|Docker|Kubernetes|Terraform|Ansible|Jenkins|GitHub Actions|CI/CD|Linux|Unix|Git|iOS|Android|Unity|Unreal Engine|Figma|Sketch|Adobe XD|Photoshop|Illustrator|Adobe Creative Suite|Jira|Confluence|Salesforce|HubSpot|SAP|QuickBooks|Google Analytics|Arduino|Raspberry Pi|SolidWorks|AutoCAD|Microsoft Office|SIEM|IAM',
};

const FAMILY = new Map<string, Family>(
  (Object.entries(FAMILIES) as [Family, string][]).flatMap(([family, names]) => names.split('|').map((n) => [n.toLowerCase(), family] as const)),
);

const familyOf = (skill: string): Family => FAMILY.get(skill.trim().toLowerCase()) ?? 'method';

/** Group names people use, by what belongs under them. The first family listed that a name fits wins. */
const HEADINGS: [Family, RegExp][] = [
  ['language', /\blanguages?\b/i],
  ['framework', /framework|librar/i],
  ['data', /database|data ?stores?/i],
  ['tool', /tool|cloud|devops|platform|infrastructure|technolog|software/i],
  ['method', /concept|method|practice|knowledge|other|skills|areas/i],
];

/** Nothing but a list of languages: a tool there would read as a mistake. */
const onlyLanguages = (g: ResumeSkillGroup) =>
  HEADINGS[0]![1].test(g.category) && !HEADINGS.slice(1).some(([, re]) => re.test(g.category)) && g.items.every((i) => !['framework', 'data', 'tool'].includes(familyOf(i)));

/** Which group a skill fits: by the group's name, then by the company it keeps. */
function groupFor(skill: string, groups: ResumeSkillGroup[]): ResumeSkillGroup | null {
  const spoken = (g: ResumeSkillGroup) => g.items.some((i) => /^(english|french|spanish|arabic|mandarin|chinese|german|hindi|urdu|italian|portuguese)\b/i.test(i.trim()));
  const open = groups.filter((g) => !spoken(g));
  const family = familyOf(skill);
  if (open.length <= 1) return open[0] && (family === 'language' || !onlyLanguages(open[0])) ? open[0] : null;
  const named = (f: Family) => open.find((g) => HEADINGS.find(([, re]) => re.test(g.category))?.[0] === f);
  const direct = named(family);
  if (direct) return direct;
  const kin = open
    .map((g) => ({ g, n: g.items.filter((i) => familyOf(i) === family).length }))
    .filter((x) => x.n > 0 && family !== 'method')
    .sort((a, b) => b.n - a.n)[0];
  if (kin) return kin.g;
  const near: Family[] = family === 'data' || family === 'method' ? ['tool', 'framework'] : family === 'framework' ? ['tool'] : ['framework'];
  return near.map(named).find(Boolean) ?? open.filter((g) => !onlyLanguages(g)).at(-1) ?? null;
}

const listed = (skill: string, groups: ResumeSkillGroup[]) => groups.some((g) => mentions(skill, g.items.join(', ')));

/** A copy of the resume with these skills in its skills section. Ones already listed there are left alone. */
export function addSkills(doc: ResumeDoc, names: string[]): { doc: ResumeDoc; added: { skill: string; category: string }[] } {
  const next = structuredClone(doc);
  const added: { skill: string; category: string }[] = [];
  for (const name of names) {
    const skill = name.trim();
    if (!skill || listed(skill, next.skills)) continue;
    let group = groupFor(skill, next.skills);
    if (!group) {
      group = { category: next.skills.length > 0 ? 'Tools' : '', items: [] };
      next.skills.push(group);
    }
    group.items.push(skill);
    added.push({ skill, category: group.category });
  }
  if (added.length > 0 && next.order.length > 0 && !next.order.includes('skills')) next.order.push('skills');
  return { doc: next, added };
}
