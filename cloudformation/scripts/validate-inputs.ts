const invalidTagMessage = (line: string) =>
    `Invalid tag "${line}". Each tag must be a non-empty key:value pair on its own line.`

export function main(): void {
    if (!process.env.TEMPLATE_FILE) {
        throw new Error('templateFile is required and must not be empty.')
    }

    if (!process.env.ROLE_ARN) {
        throw new Error('roleArn is required and must not be empty.')
    }

    const lines = (process.env.TAGS ?? '')
        .split('\n')
        .map((line) => line.replace(/\r$/, ''))
        .filter((line) => /\S/.test(line))

    if (lines.length === 0) {
        throw new Error('At least one tag is required to look up the stack.')
    }

    for (const line of lines) {
        const separator = line.indexOf(':')
        if (separator === -1) {
            throw new Error(invalidTagMessage(line))
        }

        const key = line.slice(0, separator)
        const value = line.slice(separator + 1)
        if (!/\S/.test(key) || !/\S/.test(value)) {
            throw new Error(invalidTagMessage(line))
        }
    }
}
