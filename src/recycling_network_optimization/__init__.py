"""Capacitated location of recycling sorting centres (MILP, HiGHS).

The package is country-agnostic: every location, route, fare and price is an
input file.

How a run flows through the modules (the command line ``rno`` and the local
application call the same steps):

1. ``io``        read a case folder (CSV + config.yaml) and check it (``validate``)
2. ``scenarios`` apply one sensitivity scenario to a copy of the case
3. ``prices``    convert every money amount to the base price year
4. ``prep``      compute the cost parameters P1-P4 (fixed cost per site and size,
                 assignment cost per node-site pair)
5. ``model``     build the MILP (1)-(9), solve it with HiGHS, check the solution
                 again without the solver, LP bound and second-best layout
6. ``report``    write one folder per scenario and p, and the summary table
7. ``runner``    loop over scenarios x p and send progress events
                 (``cli`` prints them, ``api`` streams them to the browser)
"""

__version__ = "0.1.0.dev0"
