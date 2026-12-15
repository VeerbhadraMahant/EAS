import { Component, type ReactNode } from 'react'
import { AlertIcon } from './icons'

interface Props {
  children: ReactNode
  resetKey: string
}

interface State {
  error: Error | null
}

// Wraps each app and the player. On a crash it shows a recovery screen instead of
// white-screening; reloading remounts from local (Dexie) state. CLAUDE.md rule 7.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="state-screen" role="alert">
          <AlertIcon style={{ width: 40, height: 40 }} />
          <h2>Something went wrong</h2>
          <p className="meta">
            Anything you entered in a test is saved on this device. Reloading restores it exactly where you left off.
          </p>
          <pre>{this.state.error.message}</pre>
          <button className="btn" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
