import { useStore } from '../lib/store';
import { Logo } from '../components/ui';

export default function Welcome() {
  const { loadDemo, startEmpty, go } = useStore.getState();
  return (
    <div className="welcome">
      <div className="inner">
        <Logo size={40} />
        <h1>Seu edital, marcado até o fim.</h1>
        <p>
          Organize o edital verticalizado por matéria, acompanhe seu progresso, planeje tarefas
          e estude com cronômetro automático e som ambiente. Tudo fica salvo neste computador.
        </p>
        <div className="row">
          <button className="btn primary lg" onClick={() => { startEmpty(); go('edital'); }}>Começar meu edital</button>
          <button className="btn lg" onClick={loadDemo}>Ver com dados de exemplo</button>
        </div>
      </div>
    </div>
  );
}
