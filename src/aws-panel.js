/**
 * aws budget/runway panel section (oz 2026-12-26 idea, slice 2
 * 2026-12-29). data is the derived json from aws-budget-viewer
 * (vm collect daily, publish scps aws-budget.json beside server
 * casu on both hosts; panel server fetches at request time and
 * replaces the embed, audit-embed pattern — renderer lives here
 * once, no python mirror). build snapshot embed is fallback,
 * age labeled, never presented fresh. account id never in payload.
 */

export function awsEmbedHtml(derived) {
  const payload = JSON.stringify(derived ?? null).replace(/</g, "\\u003c");
  return `<div id="aws-live"><script type="application/json" id="aws-data">${payload}</script><p class="muted">◆ loading…</p></div>`;
}

export function renderAwsSection(derived) {
  return `<!--casu-aws:start-->${awsEmbedHtml(derived)}<!--casu-aws:end-->`;
}

/** client renderer: headline strip + unit tabs (runway/budget/
 * egress/spot/services), one unit on screen, shape + word status
 * never color alone, whole percentages. */
export const AWS_PANEL_JS = `
(function(){
  var mount=document.getElementById('aws-live'); if(!mount) return;
  var el=document.getElementById('aws-data'); var d=null;
  try{ d=JSON.parse(el.textContent); }catch(e){}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function money(n){return n==null?'—':'$'+Number(n).toFixed(2);}
  function bar(pct,label){var p=Math.max(0,Math.min(100,Math.round(pct||0)));
    return '<div class="aws-bar" role="img" aria-label="'+esc(label)+' '+p+'%"><span style="width:'+p+'%"></span></div>';}
  if(!d||!d.credits){mount.innerHTML='<p>▲ aws budget data unavailable</p>';return;}
  var worst=d.problems&&d.problems.some(function(p){return p.level==='over';})?'● over'
    :(d.problems&&d.problems.length?'▲ watch':'■ ok');
  var age=d.snapshotAgeHours!=null?Math.round(d.snapshotAgeHours):null;
  var stale=age!=null&&age>48;
  var head='<p>'+worst+' · credits est. '+money(d.credits.estimatedRemainingUsd)+' of '+money(d.credits.initialUsd)
    +' · free plan '+esc(d.runway.freePlanDaysLeft)+'d left'
    +' · burn '+money(d.runway.burnAvgUsdPerDay)+'/day, allowance '+money(d.runway.allowanceUsdPerDay)+'/day'
    +' · egress '+esc(d.egress.mtdGb)+'/'+esc(d.egress.freeGb)+'gb ('+esc(d.egress.pctUsed)+'%)'
    +(stale?' · ▲ data '+age+'h old':'')+'</p>';
  var problems=(d.problems||[]).map(function(p){
    return '<p>'+(p.level==='over'?'●':'▲')+' '+esc(p.message)+'</p>';}).join('');
  var runway='<p>projected credits at free-plan expiry ('+esc(d.runway.freePlanExpiry)+'): <strong>'
    +money(d.runway.projectedCreditsAtExpiryUsd)+'</strong> at average burn</p>'
    +bar(d.credits.estimatedRemainingUsd/d.credits.initialUsd*100,'credits remaining')
    +(d.credits.rows||[]).map(function(c){
      return '<p data-search-item data-search="aws credit '+esc(c.description).toLowerCase()+'">'
        +esc(c.description)+': est. '+money(c.estimatedUsd)+' of '+money(c.initialUsd)
        +', expires '+esc(String(c.endDate).slice(0,10))+'</p>';}).join('');
  var budget=d.budget.status==='ok'
    ? '<p>'+esc(d.egress.month)+' gross <strong>'+money(d.budget.mtdGrossUsd)+'</strong> of '
      +money(d.budget.limitUsd)+' limit ('+esc(d.budget.pctOfLimit)+'%), forecast '+money(d.budget.forecastUsd)
      +' · credits applied '+money(d.budget.creditAppliedUsd)+', net '+money(d.budget.mtdNetUsd)+'</p>'
      +bar(d.budget.pctOfLimit,'budget used')
    : '<p>▲ budget data '+esc(d.budget.status)+'</p>';
  var egress='<p>'+esc(d.egress.month)+' egress <strong>'+esc(d.egress.mtdGb)+'gb</strong> of '
    +esc(d.egress.freeGb)+'gb free ('+esc(d.egress.pctUsed)+'%, even pace '+esc(d.egress.evenPaceGb)
    +'gb, 7d pace '+esc(d.egress.pace7GbPerDay)+'gb/day)</p>'
    +bar(d.egress.pctUsed,'egress used')
    +'<p>projected month-end '+esc(d.egress.projectedMonthEndGb[0])+'–'+esc(d.egress.projectedMonthEndGb[1])
    +'gb · overage '+money(d.egress.projectedOverageUsd[0])+'–'+money(d.egress.projectedOverageUsd[1])+'</p>';
  var spotRows=(d.spot&&d.spot.rows||[]).map(function(r){
    return '<tr data-search-item data-search="aws spot '+esc(r.shape)+'"><td data-label="shape"><strong>'+esc(r.shape)+'</strong></td>'
      +'<td data-label="on-demand/mo">'+money(r.onDemandMonthlyUsd)+'</td>'
      +'<td data-label="spot/mo">'+money(r.spotCheapestMonthlyUsd)+' ('+esc(r.cheapestAz)+', -'+esc(r.savingsPctVsOnDemand)+'%)</td>'
      +'<td data-label="spot home-az/mo">'+(r.spotHomeAzMonthlyUsd!=null?money(r.spotHomeAzMonthlyUsd):'—')+'</td>'
      +'<td data-label="interruption">'+esc(r.advisor?r.advisor.interruptionRange:'—')+'</td></tr>';}).join('');
  var scenarios=(d.spot&&d.spot.scenarios||[]).map(function(s){
    return '<p data-search-item data-search="aws runway scenario '+esc(s.label).toLowerCase()+'">'
      +esc(s.label)+': <strong>'+money(s.totalMonthlyUsd)+'/mo</strong> · credits ~'
      +esc(s.creditRunwayDays)+'d'
      +(s.cashTailToPlanExpiryUsd>0?' · cash tail ~'+money(s.cashTailToPlanExpiryUsd):' · covers free plan')
      +'</p>';}).join('');
  var spot=spotRows
    ? '<div class="table-scroll" role="region" aria-label="spot comparison, scrolls in place if needed" tabindex="0"><table><thead><tr><th>shape</th><th>on-demand/mo</th><th>spot/mo</th><th>spot home-az/mo</th><th>interruption</th></tr></thead><tbody>'
      +spotRows+'</tbody></table></div><p>runway scenarios include fixed floor est. '
      +money(d.spot.fixedMonthlyUsd)+'/mo (disk + ipv4):</p>'+scenarios
    : '<p>▲ spot comparison unavailable</p>';
  var services=(d.inventory.instances||[]).map(function(i){
    return '<p data-search-item data-search="aws instance '+esc(i.type)+' '+esc(i.state)+'">'
      +esc(i.type)+' '+esc(i.state)+' since '+esc(String(i.launch).slice(0,10))
      +(i.az?' · '+esc(i.az):'')+(i.hasVolume?', volume attached':'')+'</p>';}).join('')
    +(d.budget.status==='ok'
      ? Object.entries(d.budget.byService||{}).sort(function(a,b){return b[1]-a[1];})
          .map(function(e){return '<p>'+esc(e[0])+': '+money(e[1])+'</p>';}).join('')
      : '<p>▲ spend by service unavailable ('+esc(d.budget.status)+')</p>');
  var units=[['runway',runway],['budget',budget],['egress',egress],['spot',spot],['services',services]];
  var bar2=units.map(function(u,n){
    return '<button type="button" role="tab" data-unit-tab="'+u[0]+'" aria-selected="'+(n===0)+'">'+u[0]+'</button>';}).join('');
  var panes=units.map(function(u,n){
    return '<div data-unit-pane="'+u[0]+'"'+(n===0?'':' hidden')+'>'+u[1]+'</div>';}).join('');
  mount.innerHTML=head+problems+'<div data-unit-tabs="aws"><div class="unit-tabbar" role="tablist" aria-label="aws">'
    +bar2+'</div>'+panes+'</div>';
})();
`;
