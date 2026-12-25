import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../src/games/sky-sprint.js';

function race() {
  const player = {id:1};
  const play = game.create({roster:()=>[player], broadcast() {}});
  return {player,play};
}

test('countdown freezes racers and clients cannot set speed or position', () => {
  const {player,play} = race();
  play.message(player,{t:'drive', turn:99, d:3000, v:100});
  play.tick(-1);
  assert.equal(player.d,0);
  play.tick(.1);
  assert.equal(player.v,3);
  assert.equal(player.x,-.55);
  assert.equal(play.result().racers.length,6);
});

test('stars, mud and drift affect speed', () => {
  const {player,play} = race();
  Object.assign(player,{d:54,v:50,x:-.6});
  play.tick(.05);
  assert.equal(player.boost,2);
  Object.assign(player,{d:129,x:.55});
  play.tick(.1);
  assert.equal(player.boost,0);
  assert.ok(player.v<20);
  Object.assign(player,{d:65,x:0});
  play.message(player,{t:'drive',turn:1,drift:true});
  for(let i=3;i<=15;i++) play.tick(i/20);
  play.message(player,{t:'drive'});
  play.tick(.8);
  assert.ok(player.boost>0);
});

test('solo race ends after three laps with ranked results', () => {
  const {player,play} = race();
  for(let i=1;i<=3000 && !play.over(i/30);i++) play.tick(i/30);
  assert.equal(player.d,play.start().lap*3);
  assert.ok(player.time>0 && player.time<100);
  assert.ok(play.over(player.time));
  const {racers} = play.result();
  assert.ok(racers.every((r,i)=>!i || racers[i-1].d>=r.d));
});
