import React, { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import FieldExpressionEditor, { FIELD_VALIDATION_DEBOUNCE_MS } from './FieldExpressionEditor';

const Harness = ({ onValidate, onTypeDetected }) => {
  const [name, setName] = useState('');
  const [expression, setExpression] = useState('');
  return (
    <FieldExpressionEditor
      name={name}
      expression={expression}
      onNameChange={setName}
      onExpressionChange={setExpression}
      onValidate={onValidate}
      onTypeDetected={onTypeDetected}
    />
  );
};

const type = value =>
  fireEvent.change(screen.getByTestId('computed-col-expression'), { target: { value } });
const settle = () =>
  act(async () => {
    jest.advanceTimersByTime(FIELD_VALIDATION_DEBOUNCE_MS);
  });

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('FieldExpressionEditor', () => {
  it('validates once after typing stops and shows the detected type', async () => {
    const onValidate = jest.fn(async () => ({ valid: true, detectedType: 'metric' }));
    const onTypeDetected = jest.fn();
    render(<Harness onValidate={onValidate} onTypeDetected={onTypeDetected} />);

    type('SUM(');
    type('SUM(amount)');
    await settle();

    expect(onValidate).toHaveBeenCalledTimes(1);
    expect(onValidate).toHaveBeenCalledWith('SUM(amount)');
    expect(screen.getByTestId('detected-type-badge')).toHaveTextContent('Metric');
    expect(onTypeDetected).toHaveBeenCalledWith('metric');
  });

  it('shows the validation error and detects no type', async () => {
    const onValidate = jest.fn(async () => ({ valid: false, error: 'bad syntax' }));
    const onTypeDetected = jest.fn();
    render(<Harness onValidate={onValidate} onTypeDetected={onTypeDetected} />);

    type('SUM(');
    await settle();

    expect(screen.getByTestId('validation-result')).toHaveTextContent('bad syntax');
    expect(onTypeDetected).not.toHaveBeenCalled();
  });

  it('warns that a ref() is not allowed', () => {
    render(<Harness onValidate={jest.fn()} />);

    type(`\${ref(orders).amount}`);

    expect(screen.getByTestId('computed-col-ref-warning')).toBeInTheDocument();
  });

  it('skips validation for an empty expression', async () => {
    const onValidate = jest.fn();
    render(<Harness onValidate={onValidate} />);

    type('   ');
    await settle();

    expect(onValidate).not.toHaveBeenCalled();
  });
});
