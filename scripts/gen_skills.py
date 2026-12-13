import os, json, sys
sys.path.insert(0, os.path.dirname(__file__))
from skills_c import S
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SK=f'{ROOT}/package/.github/skills'; RT=f'{ROOT}/tests/skill-routing'
os.makedirs(RT, exist_ok=True)
def q(s): return '"'+s.replace('\\','\\\\').replace('"','\\"')+'"'
for name, d in S.items():
    os.makedirs(f'{SK}/{name}', exist_ok=True)
    fm=[f'name: {name}', f'description: {q(d["desc"])}', 'license: MIT']
    if d['slash']: fm.append('disable-model-invocation: true')
    open(f'{SK}/{name}/SKILL.md','w').write('---\n'+'\n'.join(fm)+'\n---\n\n'+d['body']+'\n')
    for fn, txt in d['refs'].items():
        sub='templates' if name=='dev-write-tests' else 'references'
        os.makedirs(f'{SK}/{name}/{sub}', exist_ok=True); open(f'{SK}/{name}/{sub}/{fn}','w').write(txt)
    open(f'{RT}/{name}.yaml','w').write(f'skill: {name}\nprompts:\n'+''.join(f'  - {json.dumps(p)}\n' for p in d['prompts']))
# routing prompts for the adapted skills
EXTRA={
'ux-design-direction':['Pick a visual direction for the dashboard','What should the new landing screen feel like?','Choose fonts and colours for the admin app','Give me three design directions for the product','The UI looks generic, set a direction'],
'ux-design-system':['Generate design tokens from our direction','Create a DESIGN.md for the project','Update the tokens after DESIGN.md changed','Set up spacing and type scales','We need a colour palette with accessible contrast'],
'ux-build-interface':['Build the settings page UI','Implement this screen with our components','Make the form look less generic','Create the card layout for the checkout view','Write the React component for the empty state'],
'ux-steer-design':['It feels too busy, simplify it','Make it look more premium','The design is too corporate','Apply this design feedback','Less colour, more whitespace please'],
'ver-review-ui':['Review the UI of the new page','Check this screen for design problems at mobile widths','Run the render checks on the dashboard','Is this interface accessible enough?','Give design findings for the checkout page'],
'ux-polish-interface':['Polish the cart page before release','Add the missing loading and error states','Fix spacing and focus styles','Final UI pass on the settings page','Make the copy and contrast better'],
'ux-motion-design':['Add a transition when the panel opens','Review the animations for reduced motion','Make the chart animate in','Which easing should this use?','The motion feels janky, fix it'],
'ux-3d-scene':['Build a 3D view of the machine layout','Add a react-three-fiber scene','Make the 3D model accessible','The 3D scene is slow, budget it','Show the product in 3D on the landing page'],
'shared-record-preference':['From now on always use pnpm','We never use default exports','I prefer short commit messages','Stop adding emojis to UI copy','Remember that we use British spelling'],
'shared-guardrails':['Why was my command refused?','What am I allowed to change as developer?','Add a rule that forbids force pushes','Explain the policy for publishing','Our organisation requires approvals for releases, set that up'],
'shared-connect-tool':['Connect our CI so build results come back','Set up the tracker connector','Configure the quality gate source','Add our document system as a publish target','Write a connector for our internal tool'],
'cond-run-autonomous':['Run REQ-SHOP-PN6T unattended','Let the agents build this slice on their own','Start an autonomous run with a budget','Continue the run after the decision was made','Stop the run, it is stuck'],
'cond-orchestrate-team':['Split this feature across several agents','Run the frontend and backend slices in parallel','Which formation fits this task?','Coordinate builders without collisions','Set up a squad for the checkout feature'],
'cond-write-contract':['Write the contract for this run','What must be true for this slice to be done?','Define the verify commands and budget','Which decisions are reserved for people here?','Prepare the task contract before delegating'],
}
for name, prompts in EXTRA.items():
    open(f'{RT}/{name}.yaml','w').write(f'skill: {name}\nprompts:\n'+''.join(f'  - {json.dumps(p)}\n' for p in prompts))
print(len(S), len(EXTRA), len(os.listdir(SK)), len(os.listdir(RT)))
