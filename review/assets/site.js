/* the page title follows the open tool (the menu's buttons are the app's [data-tab] buttons) */
(function(){var T={review:['Transaction review','Safe, MultiSend, timelock and Zodiac Roles calls in plain words. Read-only.'],
request:['Permissions request','Say what a role needs: the payload to sign, a fork test and the diff. Nothing here signs or sends.'],
proposer:['Proposer Safe','Build a proposal for a client Safe through the proposer Safe. Nothing here signs or sends.']};
function set(k){var t=T[k];if(!t)return;var h=document.querySelector('.mast h1'),s=document.querySelector('.mast .sub');
if(h)h.textContent=t[0];if(s)s.textContent=t[1];document.title=t[0]+' · KPK permissions tools';}
var mo=new MutationObserver(function(){var on=document.querySelector('.side [data-tab].on');if(on)set(on.dataset.tab)});
document.querySelectorAll('.side [data-tab]').forEach(function(b){mo.observe(b,{attributes:true,attributeFilter:['class']})});})();
