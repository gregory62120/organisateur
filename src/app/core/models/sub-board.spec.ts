import { columnFor, inSubBoard, SubBoard } from './sub-board';
import { forgetBoardColumns } from './task-state';
import { Task } from './task.model';

const board: SubBoard = {
  id: 'site',
  name: 'Site',
  color: '#000',
  tags: ['Site-web'],
  columns: [
    { id: 'idees', name: 'Idées', status: 'TODO' },
    { id: 'maquette', name: 'Maquette', status: 'IN_PROGRESS' },
    { id: 'integration', name: 'Intégration', status: 'IN_PROGRESS' },
    { id: 'ligne', name: 'En ligne', status: 'DONE' },
  ],
};

const task = (overrides: Partial<Task>) => ({ id: 't', status: 'TODO', ...overrides }) as Task;

describe('sous-kanban', () => {
  it('retient les tâches portant une étiquette, sans tenir compte de la casse', () => {
    expect(inSubBoard(board, task({ tags: ['autre', 'site-web'] }))).toBe(true);
    expect(inSubBoard(board, task({ tags: ['autre'] }))).toBe(false);
    expect(inSubBoard(board, task({}))).toBe(false);
  });

  it('suit le statut principal : première colonne reliée, ou celle choisie', () => {
    expect(columnFor(board, task({ status: 'IN_PROGRESS' })).id).toBe('maquette');
    expect(
      columnFor(board, task({ status: 'IN_PROGRESS', boardColumns: { site: 'integration' } })).id,
    ).toBe('integration');
  });

  it('ignore une colonne choisie qui ne correspond plus au statut ou n’existe plus', () => {
    expect(columnFor(board, task({ status: 'DONE', boardColumns: { site: 'maquette' } })).id).toBe(
      'ligne',
    );
    expect(columnFor(board, task({ boardColumns: { site: 'supprimée' } })).id).toBe('idees');
  });

  it('affiche quand même une tâche dont le statut n’a pas de colonne', () => {
    expect(columnFor(board, task({ status: 'VALIDATION' })).id).toBe('integration');
    const late = { ...board, columns: [board.columns[3]] };
    expect(columnFor(late, task({ status: 'TODO' })).id).toBe('ligne');
  });

  it('oublie la colonne choisie quand le statut change', () => {
    const before = task({ status: 'IN_PROGRESS', boardColumns: { site: 'integration' } });
    expect(forgetBoardColumns(before, { ...before, status: 'DONE' }).boardColumns).toBeUndefined();
    expect(forgetBoardColumns(before, { ...before, title: 'x' }).boardColumns).toEqual({
      site: 'integration',
    });
  });
});
