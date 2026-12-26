import { render, screen } from '@testing-library/react';
import { ConnectionStatus, LiveStatus } from '../StatusPills';

describe('ConnectionStatus', () => {
  it('says it is connecting while the state is unknown', () => {
    render(<ConnectionStatus online={null} />);

    expect(screen.getByText('Connecting...')).toBeInTheDocument();
  });

  it('shows Online with the success colour', () => {
    render(<ConnectionStatus online />);

    const pill = screen.getByText('Online');

    expect(pill).toBeInTheDocument();
    expect(pill).toHaveClass('text-emerald-700');
  });

  it('shows Offline with the error colour', () => {
    render(<ConnectionStatus online={false} />);

    const pill = screen.getByText('Offline');

    expect(pill).toBeInTheDocument();
    expect(pill).toHaveClass('text-red-700');
  });
});

describe('LiveStatus', () => {
  it('renders nothing when not live', () => {
    const { container } = render(<LiveStatus isLive={false} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('shows the given label when live', () => {
    render(<LiveStatus isLive label="Recording" />);

    expect(screen.getByText('Recording')).toBeInTheDocument();
  });

  it('falls back to the word Live', () => {
    render(<LiveStatus isLive />);

    expect(screen.getByText('Live')).toBeInTheDocument();
  });
});
