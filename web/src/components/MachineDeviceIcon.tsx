export function MachineDeviceIcon({ label }: { label: string }) {
    const isLaptop = label === 'MAIN' || label === 'LENOVO'
    if (!isLaptop && label !== 'R3') return null

    return (
        <span aria-hidden="true" data-machine-device={isLaptop ? 'laptop' : 'mini-pc'} className="relative block size-4 shrink-0">
            {isLaptop ? (
                <>
                    <span className="absolute inset-x-0.5 top-0.5 h-[9px] rounded-t-[2px] border-[1.5px] border-current" />
                    <span className="absolute inset-x-0 bottom-[3px] h-[1.5px] rounded-full bg-current" />
                </>
            ) : (
                <>
                    <span className="absolute inset-x-0 top-[3px] h-[10px] rounded-[3px] border-[1.5px] border-current" />
                    <span className="absolute left-[3.5px] top-[7px] h-[1.5px] w-[4px] rounded-full bg-current" />
                    <span className="absolute right-[3.5px] top-[7px] size-[1.5px] rounded-full bg-current" />
                </>
            )}
        </span>
    )
}
