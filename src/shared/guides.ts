// Prompts that help fill in a CV: the About questions and the starting skill categories.

export const PROFILE_QUESTIONS = [
  { id: "role", label: "Looking for", question: "What job do you want next?", example: "e.g. Backend engineer at an early-stage company" },
  { id: "experience", label: "Experience", question: "How much experience do you have, and in what?", example: "e.g. 3 years building web and mobile apps" },
  { id: "known", label: "Known for", question: "What do teammates come to you for?", example: "e.g. Untangling slow database queries" },
  { id: "proud", label: "Proudest accomplishment", question: "Which accomplishment are you proudest of?", example: "e.g. Cut report generation from 4 minutes to 5 seconds" },
  { id: "domains", label: "Domain experience", question: "Which industries or kinds of problems have you worked on?", example: "e.g. Insurance, internal tools, computer vision" },
  { id: "leadership", label: "Leadership", question: "Have you led or mentored anyone?", example: "e.g. Mentored 3 interns over two summers" },
] as const;

/** Everything said under About, as statements: the answered questions, then free-form notes. */
export function profileFacts(profile: { facts: string[]; answers?: Record<string, string> }): string[] {
  return [
    ...PROFILE_QUESTIONS.flatMap((q) => { const a = profile.answers?.[q.id]?.trim(); return a ? [`${q.label}: ${a}`] : []; }),
    ...profile.facts,
  ];
}

export const SKILL_TEMPLATES = [
  { name: "Programming languages", suggestions: ["Python", "JavaScript", "TypeScript", "SQL", "Java", "C++"] },
  { name: "Frameworks & libraries", suggestions: ["React", "Node.js", "Django", "Spring", "Pandas", "PyTorch"] },
  { name: "Tools & platforms", suggestions: ["Git", "Docker", "Linux", "Jira", "Excel"] },
  { name: "Cloud & databases", suggestions: ["AWS", "Azure", "Google Cloud", "PostgreSQL", "MongoDB"] },
  { name: "Data & analytics", suggestions: ["Statistics", "Machine learning", "Tableau", "Power BI", "Data visualization"] },
  { name: "Design", suggestions: ["Figma", "User research", "Prototyping", "Wireframing", "Adobe Creative Suite"] },
  { name: "Business & operations", suggestions: ["Project management", "Budgeting", "Salesforce", "Process improvement", "Agile"] },
  { name: "Communication & leadership", suggestions: ["Public speaking", "Mentoring", "Stakeholder management", "Technical writing"] },
] as const;

/** Questions asked of an entry in place of a blank bullet; each answer is one bullet. */
export const BULLET_QUESTIONS: Record<string, readonly { id: string; question: string; example: string }[]> = {
  experience: [
    { id: "did", question: "What did you build, run or improve?", example: "e.g. Built an internal dashboard that tracks open support tickets" },
    { id: "result", question: "What changed because of your work? Numbers help.", example: "e.g. Cut weekly reporting time from 6 hours to 30 minutes" },
    { id: "tools", question: "Which tools or skills did you use, and for what?", example: "e.g. Wrote the data pipeline in Python and PostgreSQL" },
    { id: "team", question: "Who did you work with, lead or support?", example: "e.g. Worked with 3 designers and mentored an intern" },
  ],
  projects: [
    { id: "what", question: "What did you make, and what does it do?", example: "e.g. A mobile app that plans meals from what is in your fridge" },
    { id: "how", question: "How did you build it?", example: "e.g. React Native front end with a Node.js API" },
    { id: "result", question: "What came of it? Users, results or recognition.", example: "e.g. 200 users in the first month; won best demo" },
  ],
  volunteering: [
    { id: "did", question: "What did you do?", example: "e.g. Organized a monthly food drive" },
    { id: "impact", question: "Who did it help, and how many?", example: "e.g. Served 80 families each month" },
  ],
  organizations: [
    { id: "did", question: "What did you organize, lead or change?", example: "e.g. Ran the spring career fair as vice president" },
    { id: "reach", question: "How many people did it involve or reach?", example: "e.g. 40 members and 300 attendees" },
  ],
};
