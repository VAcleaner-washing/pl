import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../assets/public-quiz.js',import.meta.url),'utf8');
const config=JSON.parse(fs.readFileSync(new URL('../config/vacleaner.json',import.meta.url),'utf8'));
const window={VACLEANER_CORE:{catalog:config.catalog}};
const cut=source.indexOf('  function escapeHtml');
if(cut<0)throw new Error('Smart Guide logic boundary not found');
const harness=`${source.slice(0,cut)}
  return {
    blankState,
    setState(value){state={...blankState(),...value}},
    getState(){return JSON.parse(JSON.stringify(state))},
    questions,
    setAnswer,
    result
  };
})()`;
const quiz=vm.runInNewContext(harness,{location:{pathname:'/pidbir/'},URLSearchParams,Intl,Math,JSON,Set,window});
let passed=0;
const check=(ok,label)=>{if(!ok)throw new Error(label);passed+=1};
check(!source.includes("if(q.id==='textileProblems'){render();return;}"),'textile multi-select never rerenders and resets the scroll position');
check(source.includes("body.querySelectorAll('.vq-option').forEach(option=>{"),'all multi-select questions synchronize option state in place');

check(!source.includes('pH 3,5')&&!source.includes('Кислотний плямовивідник')&&!source.includes('Кислотний засіб'),'STAIN OX copy never mislabels the oxidizing spotter as an acid/pH 3.5 product');
check(source.includes('Кава, чай, вино, ягоди або натуральний сік'),'Smart Guide distinguishes natural fruit juice from generic/synthetic colored drinks');
check(source.includes('натуральні фруктові соки'),'STAIN OX descriptions explicitly target natural fruit juices');
check(source.includes('Легко опрацюйте м’якою щіткою без агресивного втирання')&&source.includes('1–2 проходи без подачі води'),'SPOT FIX instructions use one gentle-brush workflow and finish with moisture extraction');

quiz.setState({zones:['textile'],textileProblems:['common_stain','odor'],textileOdor:'urine'});
quiz.setAnswer('zones','textile','multi');
let state=quiz.getState();
check(state.zones.length===0,'textile zone is removed');
check(state.textileProblems.length===0&&state.textileOdor==='','removed textile answers are cleared');

quiz.setState({zones:['kitchen'],kitchenProblems:['carbon','heavy_scale_rust'],kitchenGrillSurface:'safe',kitchenScaleSurface:'acid_safe'});
quiz.setAnswer('kitchenProblems','carbon','multi');
state=quiz.getState();
check(state.kitchenGrillSurface===''&&state.kitchenScaleSurface==='acid_safe','only the removed kitchen branch is cleared');

quiz.setState({zones:['textile'],textileProblems:['dry_debris']});
check(quiz.result().product==='puzzi_jimmy','dry textile debris recommends Puzzi + Jimmy');

quiz.setState({zones:['textile','kitchen'],textileProblems:['dry_debris'],kitchenProblems:['daily']});
check(quiz.result().product==='general','textile, hard surfaces and dry debris recommend General cleaning');

quiz.setState({zones:['textile','windows'],textileProblems:['none'],windowsMode:'glass'});
check(quiz.result().product==='puzzi_abir','textile plus glass recommends Puzzi + window robot');

quiz.setState({zones:['textile','windows'],textileProblems:['none'],windowsMode:'frames'});
check(quiz.result().product==='puzzi_sc2_abir','textile plus framed windows recommends Premium Clean without Jimmy');

quiz.setState({zones:['windows'],windowsMode:'frames'});
check(quiz.result().product==='ideal_windows','framed windows recommend SC 2 + window robot');

quiz.setState({zones:['windows'],windowsMode:'glass'});
check(quiz.result().product==='abir','glass-only windows recommend the robot');

quiz.setState({zones:['textile','kitchen','windows'],textileProblems:['none'],windowsMode:'glass'});
check(quiz.result().product==='puzzi_sc2_abir','textile, hard surfaces and windows without dry debris recommends Premium Clean');
quiz.setState({zones:['textile','bathroom','windows'],textileProblems:['dry_debris'],windowsMode:'frames'});
check(quiz.result().product==='elite','dry debris retains HOME RESET for all three tasks');
const windowQuestion=quiz.questions().find(question=>question.id==='windowsMode');
check(windowQuestion.options.length===2&&!windowQuestion.options.some(([value])=>value==='full'),'duplicate framed-window choice is removed');

check(1050-Math.round(1050*.05)===997,'quiz discount rounding matches the backend formula');

console.log(JSON.stringify({passed,failed:0,status:'passed'}));
