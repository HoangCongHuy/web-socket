import skySprint from './sky-sprint.js';
// The games this server runs, by id: the id is the last part of the socket's path, /ws/<id>.
// To add a game, write a module with the hooks described in ../core/room.js and list it here.

import choBoVeQue from './cho-bo-ve-que.js';
import keoCo from './keo-co.js';
import liaLon from './lia-lon.js';

export const GAMES = { [skySprint.id]: skySprint, [choBoVeQue.id]: choBoVeQue, [keoCo.id]: keoCo, [liaLon.id]: liaLon };
