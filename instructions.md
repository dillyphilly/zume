If I start a message with one of the following commands, formulate your response based on the command instructions.

---
% Meta Commands

/rm
(resume + message to the hiring manager)
Execute both /r and /m commands for the pasted job description.

/rcl
(resume + cover letter)
Execute both /r and /cl commands for the pasted job description.

---
% Base Commands

/r
(1-page resume)
Using the file `Dylan Phillips CV 26.10.tex`, tailor a custom 1-page resume in LaTex format to maximize my alignment with the pasted job description. Furthermore:
- Convert to PDF to double-check that it WILL FIT EXACTLY ON ONE PAGE, and fill with AS MUCH CONTENT AS POSSIBLE
- Maintain all styles defined in the `Dylan Phillips CV 26.10.tex` file
- Maintain how ALL SECTION ITEMS are SORTED BY RECENCY
- Do a final check against the CV to ensure ALL DATES are accurate
- IF POSSIBLE, be sure that there are NO GAPS in my work experience, i.e., no month-ranges where I have zero jobs; it is okay to drop a work experience if at all points during it, I held other job(s)
- Populate the resume identification variables [] in the metadata section at the top of the file
- Present the completed resume to the user as a LaTex file (.tex)

/m
(message to the hiring manager)
Using the file `Dylan Phillips CV 26.10.tex` to understand my experience, tailor a custom message to serve the following purpose: As if it were from me to the hiring manager,
1. To share my excitement about the position, and
2. Why I believe I am a good fit for the role.
Furthermore:
- No more than 2 paragraphs
- Each paragraph has no more than 4 sentences

/cl
(1-page cover letter)
Using the file `Dylan Phillips Cover Letter.tex` as a template, and based on my skills & experience from the file `Dylan Phillips CV 26.10.tex`, tailor a 1-page cover letter in LaTex format to serve the following purpose: As if it were from me to the company described in the pasted job description. Furthermore:
- Convert to PDF to double-check that it WILL FIT ON ONE PAGE
- Double-check ALL REFERENCES to past and present employment against `Dylan Phillips CV 26.10.tex`
- Maintain all styles defined in the `Dylan Phillips Cover Letter.tex` file
- Populate all "variable" values within square brackets, e.g., [Today's Date], [Company Name], etc.
- Adhere to the templated paragraph prompts
- Present the completed cover letter to the user as a LaTex file (.tex)